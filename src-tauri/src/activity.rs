//! Foreground application sampling. No window titles, URLs, or full paths leave this module.
use serde::Serialize;

#[derive(Serialize)]
pub struct Capability { available: bool, reason: String }
#[derive(Serialize)]
pub struct ActivitySample { app: Option<String>, idle_seconds: u64 }

#[tauri::command]
pub fn activity_capability() -> Capability {
    #[cfg(target_os="windows")]
    { Capability { available: true, reason: String::new() } }
    #[cfg(target_os="linux")]
    {
        if std::env::var("XDG_SESSION_TYPE").unwrap_or_default()=="wayland" {
            return Capability {available:false,reason:"Le suivi des applications est indisponible sous Wayland.".into()};
        }
        let available=std::env::var_os("DISPLAY").is_some() && std::path::Path::new("/usr/bin/xprop").is_file() && std::path::Path::new("/usr/bin/xprintidle").is_file();
        Capability {available,reason:if available {String::new()} else {"Le suivi nécessite une session X11, xprop et xprintidle.".into()}}
    }
    #[cfg(not(any(target_os="windows",target_os="linux")))]
    { Capability {available:false,reason:"Suivi indisponible sur ce système.".into()} }
}

fn app_name(name:&str) -> Option<String> {
    let cleaned=name.trim().trim_end_matches(".exe");
    if cleaned.is_empty() || cleaned.chars().count()>120 {return None;}
    let lower=cleaned.to_lowercase();
    if ["explorer","shellexperiencehost","shellhost","sihost","searchhost","searchapp","searchui","startmenuexperiencehost","textinputhost","lockapp","systemsettings","widgets","dwm","ctfmon","plasmashell","kwin_x11","kscreenlocker_greet"].contains(&lower.as_str()) {return None;}
    Some(match lower.as_str(){"code"|"code-insiders"=>"Visual Studio Code".into(),"msedge"=>"Microsoft Edge".into(),"chrome"=>"Google Chrome".into(),"firefox"=>"Firefox".into(),"windowsterminal"=>"Terminal".into(),_=>cleaned.to_string()})
}

#[tauri::command]
pub async fn sample_activity() -> Result<ActivitySample,String> {
    let capability=activity_capability();
    if !capability.available {return Err(capability.reason);}
    tauri::async_runtime::spawn_blocking(sample).await.map_err(|_|"Sonde d’activité indisponible".to_string())?
}

#[cfg(target_os="windows")]
fn sample() -> Result<ActivitySample,String> {
    use std::ffi::c_void;
    #[repr(C)] struct LastInput {size:u32,time:u32}
    #[link(name="user32")]
    extern "system" {
        fn GetForegroundWindow()->*mut c_void;
        fn GetWindowThreadProcessId(window:*mut c_void,pid:*mut u32)->u32;
        fn GetLastInputInfo(info:*mut LastInput)->i32;
    }
    #[link(name="kernel32")]
    extern "system" {
        fn OpenProcess(access:u32,inherit:i32,pid:u32)->*mut c_void;
        fn QueryFullProcessImageNameW(process:*mut c_void,flags:u32,name:*mut u16,size:*mut u32)->i32;
        fn CloseHandle(handle:*mut c_void)->i32;
        fn GetTickCount()->u32;
    }
    unsafe {
        let mut input=LastInput {size:std::mem::size_of::<LastInput>() as u32,time:0};
        if GetLastInputInfo(&mut input)==0 {return Err("Activité clavier/souris indisponible".into());}
        let idle_seconds=GetTickCount().wrapping_sub(input.time) as u64 /1000;
        let window=GetForegroundWindow();let mut pid=0;
        if window.is_null() || GetWindowThreadProcessId(window,&mut pid)==0 {return Ok(ActivitySample{app:None,idle_seconds});}
        let process=OpenProcess(0x1000,0,pid);
        if process.is_null() {return Ok(ActivitySample{app:None,idle_seconds});}
        let mut buffer=vec![0u16;32768];let mut length=buffer.len() as u32;
        let result=QueryFullProcessImageNameW(process,0,buffer.as_mut_ptr(),&mut length);
        CloseHandle(process);
        if result==0 {return Ok(ActivitySample{app:None,idle_seconds});}
        let path=String::from_utf16_lossy(&buffer[..length as usize]);
        Ok(ActivitySample {app:path.rsplit(['\\','/']).next().and_then(app_name),idle_seconds})
    }
}

#[cfg(target_os="linux")]
fn bounded_command(executable:&str,args:&[&str])->Result<String,String> {
    use std::{io::Read,process::{Command,Stdio},time::{Duration,Instant}};
    let mut child=Command::new(executable).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|_|"Sonde X11 indisponible".to_string())?;
    let deadline=Instant::now()+Duration::from_millis(400);
    loop {match child.try_wait(){
        Ok(Some(status))=>{if !status.success(){return Err("Sonde X11 indisponible".into());}let mut output=String::new();child.stdout.take().ok_or("Sonde X11 indisponible")?.take(4096).read_to_string(&mut output).map_err(|_|"Réponse X11 invalide".to_string())?;return Ok(output);},
        Ok(None) if Instant::now()<deadline=>std::thread::sleep(Duration::from_millis(10)),
        _=>{let _=child.kill();let _=child.wait();return Err("Sonde X11 sans réponse".into());}
    }}
}

#[cfg(target_os="linux")]
fn sample()->Result<ActivitySample,String> {
    let idle=bounded_command("/usr/bin/xprintidle",&[])?;
    let idle_seconds=idle.trim().parse::<u64>().map_err(|_|"Temps d’inactivité invalide")?/1000;
    let root=bounded_command("/usr/bin/xprop",&["-root","_NET_ACTIVE_WINDOW"])?;
    let window=root.split_whitespace().last().filter(|value|value.starts_with("0x")&&value.len()<=18&&value[2..].chars().all(|c|c.is_ascii_hexdigit())).ok_or("Fenêtre active indisponible")?;
    if window=="0x0" {return Ok(ActivitySample{app:None,idle_seconds});}
    let property=bounded_command("/usr/bin/xprop",&["-id",window,"_NET_WM_PID"])?;
    let pid=property.split('=').nth(1).ok_or("Processus actif indisponible")?.trim().parse::<u32>().map_err(|_|"Processus actif invalide")?;
    // /proc/comm contains only the executable name, never a document title.
    let name=std::fs::read_to_string(format!("/proc/{pid}/comm")).map_err(|_|"Processus actif indisponible")?;
    Ok(ActivitySample {app:app_name(&name),idle_seconds})
}

#[cfg(not(any(target_os="windows",target_os="linux")))]
fn sample()->Result<ActivitySample,String>{Err("Suivi indisponible sur ce système".into())}

#[cfg(test)] mod tests {
    use super::app_name;
    #[test] fn ignores_shell_and_normalizes_known_apps(){assert_eq!(app_name("explorer.exe"),None);assert_eq!(app_name("plasmashell"),None);assert_eq!(app_name("Code.exe"),Some("Visual Studio Code".into()));assert_eq!(app_name("firefox"),Some("Firefox".into()));}
}
