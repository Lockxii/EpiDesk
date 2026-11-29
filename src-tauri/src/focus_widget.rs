//! The focus companion is a view of the main window's timer, never another workspace owner.
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub const LABEL: &str = "focus-widget";
const COMPACT: (f64, f64) = (218.0, 42.0);
const EXPANDED: (f64, f64) = (340.0, 420.0);
const BUBBLE: (f64, f64) = (46.0, 46.0);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WidgetMode { #[default] Compact, Expanded, Bubble }

impl WidgetMode {
    fn size(self) -> (f64, f64) { match self { Self::Compact => COMPACT, Self::Expanded => EXPANDED, Self::Bubble => BUBBLE } }
}

#[derive(Clone, Copy, Default)]
struct Layout { mode: WidgetMode, compact_offset: (f64, f64) }

#[derive(Default)]
pub struct WidgetPlacement {
    layout: Mutex<Layout>,
    grab: Mutex<Option<GrabPoint>>,
    opening: Mutex<()>,
    ready: AtomicBool,
    requested: AtomicBool,
}

#[derive(Clone, Copy, serde::Deserialize)]
pub struct GrabPoint { x: f64, y: f64 }

impl GrabPoint {
    fn within_header(self, width: f64) -> bool {
        (0.0..width).contains(&self.x) && (0.0..COMPACT.1).contains(&self.y)
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DragPhase { Start, Move, End }

/// Keep the right edge fixed when expanding, and keep the entire panel in the monitor's usable area.
fn position(right: i32, top: i32, width: i32, height: i32, area: (i32, i32, i32, i32)) -> (i32, i32) {
    let (x, y, w, h) = area;
    ((right - width).clamp(x, x + (w - width).max(0)), top.clamp(y, y + (h - height).max(0)))
}

fn bounds_for(layout: Layout, old: (i32, i32), mode: WidgetMode, scale: f64, area: (i32, i32, i32, i32))
    -> ((i32, i32, i32, i32), Layout, &'static str) {
    let (width, height) = mode.size();
    let width = ((width * scale).round() as i32).min(area.2);
    let height = ((height * scale).round() as i32).min(area.3);
    let compact_width = ((COMPACT.0 * scale).round() as i32).min(area.2);
    let compact_x = old.0 + (layout.compact_offset.0 * scale).round() as i32;
    let compact_y = old.1 + (layout.compact_offset.1 * scale).round() as i32;
    let left = compact_x - area.0 + compact_width / 2 < area.2 / 2;
    let inset = (6.0 * scale).round() as i32;
    let (right, top) = match mode {
        WidgetMode::Compact => (compact_x + width, compact_y),
        WidgetMode::Expanded => (compact_x + compact_width, compact_y),
        WidgetMode::Bubble => (if left { area.0 + inset + width } else { area.0 + area.2 - inset }, compact_y + ((COMPACT.1 - BUBBLE.1) * scale / 2.0).round() as i32),
    };
    let (x, y) = position(right, top, width, height, area);
    let compact_offset = if mode == WidgetMode::Compact { (0.0, 0.0) } else { ((compact_x - x) as f64 / scale, (compact_y - y) as f64 / scale) };
    ((x, y, width, height), Layout { mode, compact_offset }, if left { "left" } else { "right" })
}

#[cfg(windows)]
fn set_bounds(window: &WebviewWindow, bounds: (i32, i32, i32, i32)) -> Result<(), String> {
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" { fn SetWindowPos(window: *mut c_void, after: *mut c_void, x: i32, y: i32, width: i32, height: i32, flags: u32) -> i32; }
    const KEEP_Z_ORDER_AND_FOCUS: u32 = 0x0004 | 0x0010;
    let hwnd = window.hwnd().map_err(|_| "Fenêtre du widget indisponible")?;
    let (x, y, width, height) = bounds;
    if unsafe { SetWindowPos(hwnd.0, std::ptr::null_mut(), x, y, width, height, KEEP_Z_ORDER_AND_FOCUS) } == 0 {
        return Err("Impossible d’ajuster la fenêtre du widget".into());
    }
    Ok(())
}

#[cfg(not(windows))]
fn set_bounds(window: &WebviewWindow, (x, y, width, height): (i32, i32, i32, i32)) -> Result<(), String> {
    window.set_size(tauri::PhysicalSize::new(width as u32, height as u32)).map_err(|_| "Impossible de redimensionner le widget")?;
    window.set_position(PhysicalPosition::new(x, y)).map_err(|_| "Impossible de déplacer le widget".into())
}

fn resize(window: &WebviewWindow, mode: WidgetMode) -> Result<(), String> {
    let placement = window.state::<WidgetPlacement>();
    let mut current = placement.layout.lock().map_err(|_| "Position du widget indisponible")?;
    let old = window.outer_position().map_err(|_| "Position du widget indisponible")?;
    let monitor = window.current_monitor().map_err(|_| "Écran du widget indisponible")?.ok_or("Écran du widget indisponible")?;
    let area = monitor.work_area();
    let (bounds, next, side) = bounds_for(*current, (old.x, old.y), mode, monitor.scale_factor(),
        (area.position.x, area.position.y, area.size.width as i32, area.size.height as i32));
    if current.mode != mode { set_bounds(window, bounds)?; }
    let (origin_x, origin_y) = if mode == WidgetMode::Compact { current.compact_offset } else { next.compact_offset };
    *current = next;
    window.emit("focus-widget:expanded", serde_json::json!({"mode":mode,"originX":origin_x,"originY":origin_y,"side":side}))
        .map_err(|_| "Impossible de synchroniser la taille du widget".into())
}

#[tauri::command]
pub async fn open_focus_widget(app: AppHandle) -> Result<(), String> {
    let placement = app.state::<WidgetPlacement>();
    let _opening = placement.opening.lock().map_err(|_| "Widget indisponible")?;
    placement.requested.store(true, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(LABEL) {
        resize(&window, WidgetMode::Compact)?;
        if placement.ready.load(Ordering::SeqCst) { show_if_requested(&window, &placement)?; }
        return Ok(());
    }
    placement.ready.store(false, Ordering::SeqCst);
    *placement.layout.lock().map_err(|_| "Position du widget indisponible")? = Layout::default();
    let main = app.get_webview_window("main").ok_or("Fenêtre EpiDesk indisponible")?;
    let (width, height) = COMPACT;
    let monitor = main.current_monitor().map_err(|_| "Écran indisponible")?;
    let mut builder = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("index.html?focus-widget=1".into()))
        .title("Focus — EpiDesk").inner_size(width, height).resizable(false).maximizable(false).minimizable(false)
        .decorations(false).transparent(true).shadow(false).always_on_top(true).skip_taskbar(true).focused(false).visible(false);
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let width = width.min(area.size.width as f64 / scale);
        let height = height.min(area.size.height as f64 / scale);
        let (x, y) = position(area.position.x + area.size.width as i32 - (18.0 * scale) as i32,
            area.position.y + (18.0 * scale) as i32, (width * scale).round() as i32, (height * scale).round() as i32,
            (area.position.x, area.position.y, area.size.width as i32, area.size.height as i32));
        builder = builder.inner_size(width, height).position(x as f64 / scale, y as f64 / scale);
    }
    let window = builder.build().map_err(|_| "Impossible de créer le widget de focus")?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Some(widget) = handle.get_webview_window(LABEL) { let _ = hide_widget(&widget); }
            let _ = handle.emit_to("main", "focus-widget:command", serde_json::json!({"type":"close"}));
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn show_focus_widget(window: WebviewWindow) -> Result<(), String> {
    if window.label() != LABEL { return Err("Affichage réservé au widget".into()); }
    let placement = window.state::<WidgetPlacement>();
    placement.ready.store(true, Ordering::SeqCst);
    show_if_requested(&window, &placement)
}

fn show_if_requested(window: &WebviewWindow, placement: &WidgetPlacement) -> Result<(), String> {
    if placement.requested.load(Ordering::SeqCst) {
        window.show().map_err(|_| "Impossible d’afficher le widget")?;
        if !placement.requested.load(Ordering::SeqCst) { window.hide().map_err(|_| "Impossible de masquer le widget")?; }
    }
    Ok(())
}

/// Application commands are not automatically restricted by plugin capabilities. The widget only manages its window.
pub fn allowed_command(command: &str) -> bool { matches!(command, "resize_focus_widget" | "close_focus_widget" | "drag_focus_widget" | "show_focus_widget") }

#[tauri::command]
pub async fn drag_focus_widget(window: WebviewWindow, phase: DragPhase, grab: Option<GrabPoint>) -> Result<(), String> {
    if window.label() != LABEL { return Err("Déplacement réservé au widget".into()); }
    let placement = window.state::<WidgetPlacement>();
    let mut held = placement.grab.lock().map_err(|_| "Déplacement indisponible")?;
    let grab = match phase {
        DragPhase::Start => {
            let width = window.inner_size().map_err(|_| "Taille du widget indisponible")?.width as f64;
            let scale = window.scale_factor().map_err(|_| "Échelle du widget indisponible")?;
            *held = Some(grab.filter(|point| point.within_header(width / scale)).ok_or("Point de prise hors du widget")?);
            return Ok(());
        }
        DragPhase::Move => *held,
        DragPhase::End => held.take(),
    };
    let Some(grab) = grab else { return Ok(()) };
    let cursor = window.cursor_position().map_err(|_| "Curseur du widget indisponible")?;
    let Some(monitor) = window.monitor_from_point(cursor.x, cursor.y).map_err(|_| "Écran du curseur indisponible")? else { return Ok(()) };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let (width, height) = placement.layout.lock().map_err(|_| "Taille du widget indisponible")?.mode.size();
    let width = (width * scale).round() as i32;
    let height = (height * scale).round() as i32;
    let (x, y) = position((cursor.x - grab.x * scale).round() as i32 + width, (cursor.y - grab.y * scale).round() as i32, width, height,
        (area.position.x, area.position.y, area.size.width as i32, area.size.height as i32));
    let target = PhysicalPosition::new(x, y);
    if window.outer_position().ok() != Some(target) { window.set_position(target).map_err(|_| "Impossible de déplacer le widget")?; }
    Ok(())
}

#[tauri::command]
pub async fn resize_focus_widget(app: AppHandle, mode: WidgetMode) -> Result<(), String> {
    let window = app.get_webview_window(LABEL).ok_or("Widget de focus fermé")?;
    resize(&window, mode)
}

fn hide_widget(window: &WebviewWindow) -> Result<(), String> {
    let placement = window.state::<WidgetPlacement>();
    placement.requested.store(false, Ordering::SeqCst);
    window.hide().map_err(|_| "Impossible de masquer le widget".into())
}

#[tauri::command]
pub async fn close_focus_widget(app: AppHandle) -> Result<(), String> {
    app.state::<WidgetPlacement>().requested.store(false, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(LABEL) { hide_widget(&window)?; }
    Ok(())
}

/// The main window saves its state before destruction. Destroy the companion only once that succeeds.
pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        if let Some(widget) = window.app_handle().get_webview_window(LABEL) { let _ = widget.destroy(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn expanding_preserves_the_right_edge_and_stays_on_screen() {
        assert_eq!(position(1902, 18, 400, 560, (0, 0, 1920, 1040)), (1502, 18));
        assert_eq!(position(1902, 970, 400, 560, (0, 0, 1920, 1040)), (1502, 480));
        assert_eq!(position(-18, 20, 400, 560, (-1920, 0, 1920, 1040)), (-418, 20));
        assert_eq!(position(-1850, -20, 400, 560, (-1920, 0, 1920, 1040)), (-1920, 0));
    }
    #[test] fn widget_cannot_call_workspace_or_agent_commands() {
        for command in ["resize_focus_widget", "close_focus_widget", "drag_focus_widget", "show_focus_widget"] { assert!(allowed_command(command)); }
        for command in ["save_workspace", "load_workspace", "agent_run", "agent_write", "set_agent_key", "open_focus_widget"] { assert!(!allowed_command(command)); }
    }
    #[test] fn drag_grips_are_local_to_the_visible_header() {
        assert!(GrabPoint { x: 48.0, y: 21.0 }.within_header(COMPACT.0));
        for (x, y) in [(f64::NAN, 1.0), (-1.0, 0.0), (218.0, 1.0), (20.0, 42.0), (24.0, -1.0)] {
            assert!(!GrabPoint { x, y }.within_header(COMPACT.0));
        }
    }
    #[test] fn collapsing_returns_to_the_dragged_point_even_after_clamping() {
        let area = (-1920, 0, 1920, 1040);
        let (opened, expanded, _) = bounds_for(Layout::default(), (-1850, 970), WidgetMode::Expanded, 1.0, area);
        assert_eq!(opened, (-1920, 620, 340, 420));
        let (closed, compact, _) = bounds_for(expanded, (opened.0 + 40, opened.1 - 20), WidgetMode::Compact, 1.0, area);
        assert_eq!(closed, (-1810, 950, 218, 42));
        assert_eq!(compact.compact_offset, (0.0, 0.0));
    }
    #[test] fn collapse_scales_the_offset_when_dragged_onto_a_different_monitor() {
        let (opened, expanded, _) = bounds_for(Layout::default(), (300, 400), WidgetMode::Expanded, 1.5, (0, 0, 1920, 1080));
        assert_eq!(opened, (117, 400, 510, 630));
        let (closed, _, _) = bounds_for(expanded, (-900, 150), WidgetMode::Compact, 1.0, (-1920, 0, 1920, 1080));
        assert_eq!(closed, (-778, 150, 218, 42));
    }
    #[test] fn bubble_snaps_to_the_nearest_edge_and_restores_the_capsule_after_panel_or_bubble() {
        let area = (-1920, 0, 1920, 1040);
        for (initial, bubble_x, edge) in [((-1700, 850), -1914, "left"), ((-360, 850), -52, "right")] {
            let (opened, expanded, _) = bounds_for(Layout::default(), initial, WidgetMode::Expanded, 1.0, area);
            let (docked, bubble, actual_edge) = bounds_for(expanded, (opened.0, opened.1), WidgetMode::Bubble, 1.0, area);
            assert_eq!((docked, actual_edge), ((bubble_x, 848, 46, 46), edge));
            let (restored, _, _) = bounds_for(bubble, (docked.0, docked.1), WidgetMode::Compact, 1.0, area);
            assert_eq!(restored, (initial.0, initial.1, 218, 42));
        }
    }
}
