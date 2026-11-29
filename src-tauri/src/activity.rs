//! Foreground application sampling. No window titles, URLs, or full paths leave this module: only the name of an
//! application, the time spent in it and, as a picture, its icon.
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
pub async fn sample_activity(app:tauri::AppHandle) -> Result<ActivitySample,String> {
    let capability=activity_capability();
    if !capability.available {return Err(capability.reason);}
    let icons=icons_dir(&app).ok();
    tauri::async_runtime::spawn_blocking(move||sample(icons)).await.map_err(|_|"Sonde d’activité indisponible".to_string())?
}

// WebView2 throttles JavaScript intervals when the main window is minimized.
// This wait reads nothing; the caller checks the session is still active before sampling again.
#[tauri::command]
pub async fn wait_activity_poll() {
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
}

#[cfg(target_os="windows")]
fn sample(icons:Option<std::path::PathBuf>) -> Result<ActivitySample,String> {
    use std::ffi::c_void;
    #[repr(C)] struct LastInput {size:u32,time:u32}
    #[link(name="user32")]
    extern "system" {
        fn GetForegroundWindow()->*mut c_void;
        fn GetWindowThreadProcessId(window:*mut c_void,pid:*mut u32)->u32;
        fn GetClassNameW(window:*mut c_void,class:*mut u16,size:i32)->i32;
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
        if idle_seconds>=60 {return Ok(ActivitySample{app:None,idle_seconds});}
        let window=GetForegroundWindow();let mut pid=0;
        if window.is_null() || GetWindowThreadProcessId(window,&mut pid)==0 {return Ok(ActivitySample{app:None,idle_seconds});}
        let process=OpenProcess(0x1000,0,pid);
        if process.is_null() {return Ok(ActivitySample{app:None,idle_seconds});}
        let mut buffer=vec![0u16;32768];let mut length=buffer.len() as u32;
        let result=QueryFullProcessImageNameW(process,0,buffer.as_mut_ptr(),&mut length);
        CloseHandle(process);
        if result==0 {return Ok(ActivitySample{app:None,idle_seconds});}
        let path=String::from_utf16_lossy(&buffer[..length as usize]);
        let file=path.rsplit(['\\','/']).next().unwrap_or("");
        // Explorer hosts both actual folder windows and the desktop/taskbar. Only folders count.
        let app=if file.eq_ignore_ascii_case("explorer.exe"){
            let mut class=[0u16;64];
            let length=GetClassNameW(window,class.as_mut_ptr(),class.len() as i32);
            let class=String::from_utf16_lossy(&class[..length as usize]);
            matches!(class.as_str(),"CabinetWClass"|"ExploreWClass").then(||"Explorateur de fichiers".to_owned())
        }else{app_name(file)};
        // The first time an application is seen, its icon is read from its program and kept.
        if let (Some(name),Some(dir))=(&app,&icons) {remember_icon(dir,name,&path);}
        Ok(ActivitySample {app,idle_seconds})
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
fn sample(_icons:Option<std::path::PathBuf>)->Result<ActivitySample,String> {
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
fn sample(_icons:Option<std::path::PathBuf>)->Result<ActivitySample,String>{Err("Suivi indisponible sur ce système".into())}

// --- Icons of the applications seen. Each one is read once from its program, kept as a small PNG named after the
// application in the app's data folder, and given to the interface as a picture. The program's path stays here.

fn icons_dir(app:&tauri::AppHandle)->Result<std::path::PathBuf,String>{
    use tauri::Manager;
    app.path().app_data_dir().map(|dir|dir.join("app-icons")).map_err(|_|"Dossier des icônes indisponible".into())
}
/// The file of an application's icon: the plain letters of its name, and a short hash of the exact name so that two names
/// never share one (« Claude » and « claude » are two programs, on a disk that does not tell capitals apart).
fn icon_file(dir:&std::path::Path,name:&str)->std::path::PathBuf{
    let lower=name.to_lowercase();
    let mut key=String::new();
    for c in lower.chars(){ if c.is_ascii_alphanumeric(){key.push(c);} else if !key.is_empty()&&!key.ends_with('-'){key.push('-');} if key.len()>=48{break;} }
    let hash=name.bytes().fold(0x811c_9dc5u32,|hash,byte|(hash^byte as u32).wrapping_mul(0x0100_0193));
    dir.join(format!("{}-{hash:08x}.png",key.trim_matches('-')))
}
/// A PNG file for these pixels (four bytes each: red, green, blue, opacity). Not compressed: an icon is a few kilobytes.
fn png(width:u32,height:u32,rgba:&[u8])->Vec<u8>{
    fn crc(bytes:&[u8])->u32{let mut c=0xffff_ffffu32;for &byte in bytes{c^=byte as u32;for _ in 0..8{c=if c&1!=0{0xedb8_8320^(c>>1)}else{c>>1};}}!c}
    fn chunk(out:&mut Vec<u8>,kind:&[u8;4],data:&[u8]){out.extend((data.len() as u32).to_be_bytes());let start=out.len();out.extend(kind);out.extend(data);let sum=crc(&out[start..]);out.extend(sum.to_be_bytes());}
    let mut raw=Vec::with_capacity(rgba.len()+height as usize);
    for row in rgba.chunks_exact(width as usize*4){raw.push(0);raw.extend(row);}
    let mut packed=vec![0x78,0x01];
    let mut blocks=raw.chunks(65_535).peekable();
    while let Some(block)=blocks.next(){packed.push(u8::from(blocks.peek().is_none()));packed.extend((block.len() as u16).to_le_bytes());packed.extend((!(block.len() as u16)).to_le_bytes());packed.extend(block);}
    let (mut a,mut b)=(1u32,0u32);
    for &byte in &raw{a=(a+byte as u32)%65_521;b=(b+a)%65_521;}
    packed.extend(((b<<16)|a).to_be_bytes());
    let mut out=vec![0x89,b'P',b'N',b'G',0x0d,0x0a,0x1a,0x0a];
    let mut header=Vec::new();header.extend(width.to_be_bytes());header.extend(height.to_be_bytes());header.extend([8,6,0,0,0]);
    chunk(&mut out,b"IHDR",&header);chunk(&mut out,b"IDAT",&packed);chunk(&mut out,b"IEND",&[]);
    out
}

/// The icon of a program as pixels (width, height, then red, green, blue and opacity for each), at about `size` pixels a side.
#[cfg(target_os="windows")]
fn icon_pixels(path:&str,size:i32)->Option<(u32,u32,Vec<u8>)>{
    use std::{ffi::c_void,ptr::null_mut};
    #[repr(C)] struct IconInfo{icon:i32,x:u32,y:u32,mask:*mut c_void,color:*mut c_void}
    #[repr(C)] struct Bitmap{kind:i32,width:i32,height:i32,width_bytes:i32,planes:u16,bits_pixel:u16,bits:*mut c_void}
    #[repr(C)] struct BitmapInfo{size:u32,width:i32,height:i32,planes:u16,bit_count:u16,compression:u32,size_image:u32,x_ppm:i32,y_ppm:i32,used:u32,important:u32,colors:[u32;3]}
    #[link(name="user32")]
    extern "system" {
        fn PrivateExtractIconsW(file:*const u16,index:i32,cx:i32,cy:i32,icons:*mut *mut c_void,ids:*mut u32,count:u32,flags:u32)->u32;
        fn GetIconInfo(icon:*mut c_void,info:*mut IconInfo)->i32;
        fn DestroyIcon(icon:*mut c_void)->i32;
        fn GetDC(window:*mut c_void)->*mut c_void;
        fn ReleaseDC(window:*mut c_void,dc:*mut c_void)->i32;
    }
    #[link(name="gdi32")]
    extern "system" {
        fn GetObjectW(object:*mut c_void,size:i32,out:*mut c_void)->i32;
        fn GetDIBits(dc:*mut c_void,bitmap:*mut c_void,start:u32,lines:u32,bits:*mut c_void,info:*mut BitmapInfo,usage:u32)->i32;
        fn DeleteObject(object:*mut c_void)->i32;
    }
    // The system call takes a path of 260 characters at most.
    let wide:Vec<u16>=path.encode_utf16().chain(Some(0)).collect();
    if wide.len()>260 {return None;}
    unsafe {
        let mut icon:*mut c_void=null_mut();
        let found=PrivateExtractIconsW(wide.as_ptr(),0,size,size,&mut icon,null_mut(),1,0);
        if found==0||found==u32::MAX||icon.is_null() {return None;}
        let mut info=IconInfo{icon:0,x:0,y:0,mask:null_mut(),color:null_mut()};
        let known=GetIconInfo(icon,&mut info)!=0;
        let mut result=None;
        if known&&!info.color.is_null() {
            let mut shape=Bitmap{kind:0,width:0,height:0,width_bytes:0,planes:0,bits_pixel:0,bits:null_mut()};
            if GetObjectW(info.color,std::mem::size_of::<Bitmap>() as i32,&mut shape as *mut Bitmap as *mut c_void)!=0&&shape.width>0&&shape.height>0&&shape.width<=256&&shape.height<=256 {
                let (width,height)=(shape.width,shape.height);
                let dc=GetDC(null_mut());
                // Rows from the top, four bytes a pixel: blue, green, red, opacity.
                let read=|bitmap:*mut c_void|->Option<Vec<u8>>{
                    if bitmap.is_null() {return None;}
                    let mut header=BitmapInfo{size:40,width,height:-height,planes:1,bit_count:32,compression:0,size_image:0,x_ppm:0,y_ppm:0,used:0,important:0,colors:[0;3]};
                    let mut bits=vec![0u8;(width*height*4) as usize];
                    (GetDIBits(dc,bitmap,0,height as u32,bits.as_mut_ptr() as *mut c_void,&mut header,0)==height).then_some(bits)
                };
                let (color,mask)=(read(info.color),read(info.mask));
                ReleaseDC(null_mut(),dc);
                if let Some(mut pixels)=color {
                    // An old icon has no opacity of its own: its mask says where it is see-through (white).
                    let opacity=pixels.chunks_exact(4).any(|pixel|pixel[3]!=0);
                    for (index,pixel) in pixels.chunks_exact_mut(4).enumerate(){
                        pixel.swap(0,2);
                        if !opacity {pixel[3]=match &mask{Some(mask) if mask[index*4]!=0=>0,_=>255};}
                    }
                    result=Some((width as u32,height as u32,pixels));
                }
            }
        }
        if !info.color.is_null() {DeleteObject(info.color);}
        if !info.mask.is_null() {DeleteObject(info.mask);}
        DestroyIcon(icon);
        result
    }
}
/// Reads the icon of the program at `path` and keeps it under the application's name. Tried once per name while the app runs.
#[cfg(target_os="windows")]
fn remember_icon(dir:&std::path::Path,name:&str,path:&str){
    static TRIED:std::sync::Mutex<Option<std::collections::HashSet<String>>>=std::sync::Mutex::new(None);
    if !TRIED.lock().unwrap_or_else(|error|error.into_inner()).get_or_insert_with(Default::default).insert(name.to_string()) {return;}
    let file=icon_file(dir,name);
    if file.is_file() {return;}
    if let Some((width,height,pixels))=icon_pixels(path,64) { let _=std::fs::create_dir_all(dir); let _=std::fs::write(file,png(width,height,&pixels)); }
}
/// Looks among the running programs for the applications that have no icon yet (those recorded before icons were kept).
#[cfg(target_os="windows")]
fn find_running(dir:&std::path::Path,wanted:&[&String]){
    use std::ffi::c_void;
    #[repr(C)] struct Entry{size:u32,usage:u32,pid:u32,heap:usize,module:u32,threads:u32,parent:u32,priority:i32,flags:u32,exe:[u16;260]}
    #[link(name="kernel32")]
    extern "system" {
        fn CreateToolhelp32Snapshot(flags:u32,pid:u32)->*mut c_void;
        fn Process32FirstW(snapshot:*mut c_void,entry:*mut Entry)->i32;
        fn Process32NextW(snapshot:*mut c_void,entry:*mut Entry)->i32;
        fn OpenProcess(access:u32,inherit:i32,pid:u32)->*mut c_void;
        fn QueryFullProcessImageNameW(process:*mut c_void,flags:u32,name:*mut u16,size:*mut u32)->i32;
        fn CloseHandle(handle:*mut c_void)->i32;
    }
    let mut seen=std::collections::HashSet::new();
    unsafe {
        let snapshot=CreateToolhelp32Snapshot(2,0);
        if snapshot.is_null()||snapshot as isize==-1 {return;}
        let mut entry:Entry=std::mem::zeroed();
        entry.size=std::mem::size_of::<Entry>() as u32;
        let mut more=Process32FirstW(snapshot,&mut entry)!=0;
        while more {
            let length=entry.exe.iter().position(|&unit|unit==0).unwrap_or(entry.exe.len());
            if let Some(name)=app_name(&String::from_utf16_lossy(&entry.exe[..length])) {
                if wanted.iter().any(|item|**item==name)&&seen.insert(name.clone()) {
                    let process=OpenProcess(0x1000,0,entry.pid);
                    if !process.is_null() {
                        let mut buffer=vec![0u16;32768];let mut size=buffer.len() as u32;
                        if QueryFullProcessImageNameW(process,0,buffer.as_mut_ptr(),&mut size)!=0 {remember_icon(dir,&name,&String::from_utf16_lossy(&buffer[..size as usize]));}
                        CloseHandle(process);
                    }
                }
            }
            more=Process32NextW(snapshot,&mut entry)!=0;
        }
        CloseHandle(snapshot);
    }
}

/// The icons known for these application names, each as a `data:` address of a PNG. A name without an icon is simply absent.
#[tauri::command]
pub async fn app_icons(app:tauri::AppHandle,names:Vec<String>)->Result<std::collections::HashMap<String,String>,String>{
    use base64::Engine;
    let dir=icons_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move||{
        let names:Vec<String>=names.into_iter().filter(|name|!name.trim().is_empty()&&name.chars().count()<=120).take(80).collect();
        #[cfg(target_os="windows")]
        { let missing:Vec<&String>=names.iter().filter(|name|!icon_file(&dir,name).is_file()).collect(); if !missing.is_empty() {find_running(&dir,&missing);} }
        let mut found=std::collections::HashMap::new();
        for name in &names {
            if let Ok(bytes)=std::fs::read(icon_file(&dir,name)) {
                if bytes.len()<=300_000&&bytes.starts_with(&[0x89,b'P',b'N',b'G',0x0d,0x0a,0x1a,0x0a]) {found.insert(name.clone(),format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(&bytes)));}
            }
        }
        Ok(found)
    }).await.map_err(|_|"Icônes indisponibles".to_string())?
}

#[cfg(test)] mod tests {
    use super::*;
    #[cfg(target_os="windows")]
    #[test] #[ignore] fn live_foreground_without_saving_icons(){
        let reading=sample(None).expect("sonde Windows");
        assert!(reading.app.as_ref().is_none_or(|name|!name.is_empty()&&!name.contains(['\\','/'])));
        println!("Application détectée : {} ; poste inactif : {}",reading.app.is_some(),reading.idle_seconds>=60);
    }
    #[test] fn ignores_shell_and_normalizes_known_apps(){assert_eq!(app_name("explorer.exe"),None);assert_eq!(app_name("plasmashell"),None);assert_eq!(app_name("Code.exe"),Some("Visual Studio Code".into()));assert_eq!(app_name("firefox"),Some("Firefox".into()));}
    #[test] fn icons_are_named_after_the_application_and_written_as_valid_png(){
        let dir=std::path::Path::new("icons");
        assert_eq!(icon_file(dir,"Visual Studio Code").file_name().unwrap().to_str().unwrap().rsplit_once('-').unwrap().0,"visual-studio-code");
        // Two names never share a file, whatever their letters; a name cannot leave the folder.
        assert_ne!(icon_file(dir,"Écran"),icon_file(dir,"Ecran"));
        assert_ne!(icon_file(dir,"日本"),icon_file(dir,"中文"));
        assert_ne!(icon_file(dir,"Claude"),icon_file(dir,"claude"));
        assert_eq!(icon_file(dir,"Google Chrome"),icon_file(dir,"Google Chrome"));
        let sly=icon_file(dir,"..\\..\\evil/../x");
        assert_eq!(sly.parent(),Some(dir));
        assert!(!sly.file_name().unwrap().to_str().unwrap().contains(".."));
        // A 2 × 2 picture: the signature, the size, the pixels kept as they are, the closing chunk with its well-known checksum.
        let pixels=[255,0,0,255, 0,255,0,255, 0,0,255,255, 0,0,0,0];
        let file=png(2,2,&pixels);
        assert_eq!(&file[..8],&[0x89,b'P',b'N',b'G',0x0d,0x0a,0x1a,0x0a]);
        assert_eq!(&file[12..16],b"IHDR");
        assert_eq!(&file[16..24],&[0,0,0,2,0,0,0,2]);
        assert_eq!(&file[24..29],&[8,6,0,0,0]);
        let data=file.windows(4).position(|part|part==b"IDAT").unwrap()+4;
        // zlib header, one stored block of 2 × (1 + 8) bytes, then the rows each behind a zero.
        assert_eq!(&file[data..data+7],&[0x78,0x01,1,18,0,!18u8,0xff]);
        assert_eq!(&file[data+7..data+16],&[0,255,0,0,255,0,255,0,255]);
        assert_eq!(&file[file.len()-12..],&[0,0,0,0,b'I',b'E',b'N',b'D',0xae,0x42,0x60,0x82]);
    }
    /// Reads the icon of a program of this computer: `cargo test live_icon -- --ignored --nocapture`.
    #[cfg(target_os="windows")]
    #[test] #[ignore] fn live_icon_of_a_real_program(){
        let system=std::env::var("SystemRoot").unwrap_or_else(|_|"C:\\Windows".into());
        let mut seen=0;
        for program in [format!("{system}\\System32\\notepad.exe"),format!("{system}\\explorer.exe"),format!("{system}\\System32\\cmd.exe"),std::env::var("EPIDESK_ICON_OF").unwrap_or_default()] {
            if program.is_empty() {continue;}
            let Some((width,height,pixels))=icon_pixels(&program,64) else {println!("{program} : pas d’icône");continue;};
            let (opaque,clear)=(pixels.chunks_exact(4).filter(|pixel|pixel[3]>200).count(),pixels.chunks_exact(4).filter(|pixel|pixel[3]==0).count());
            println!("{program} : {width} × {height}, {opaque} points opaques, {clear} transparents");
            assert!(width>=16&&height>=16&&opaque>50);
            let name=std::path::Path::new(&program).file_stem().unwrap().to_string_lossy().into_owned();
            let out=std::env::temp_dir().join(format!("epidesk-icon-{name}.png"));
            std::fs::write(&out,png(width,height,&pixels)).unwrap();
            println!("  -> {}",out.display());
            seen+=1;
        }
        assert!(seen>=1);
        assert!(icon_pixels("C:\\absent\\rien.exe",64).is_none());
    }
}
