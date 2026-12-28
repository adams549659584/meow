//! 桌面端老板键：同进程注册系统级全局热键，触发时通知前端执行「暂停 + 静音 + 隐藏/恢复」。
//!
//! Windows 用 Win32 `RegisterHotKey`（系统级，应用隐藏/失焦仍生效），
//! 在独立消息线程上收 `WM_HOTKEY`，通过 WebView eval 派发 DOM 事件给前端。
//! 其他平台暂时只支持应用内快捷键（返回 unsupported，由前端提示），不引入新依赖。

use std::sync::mpsc::{channel, Sender};
use tauri::AppHandle;

pub const DEFAULT_SHORTCUT: &str = "CommandOrControl+Alt+B";

pub struct BossKeyState {
    #[cfg(windows)]
    tx: Sender<Cmd>,
    #[cfg(not(windows))]
    _priv: (),
}

#[cfg(windows)]
enum Cmd {
    Set {
        shortcut: String,
        reply: std::sync::mpsc::SyncSender<Result<(), String>>,
    },
}

pub fn supported() -> bool {
    cfg!(windows)
}

pub fn init(app: &AppHandle) -> BossKeyState {
    #[cfg(windows)]
    {
        let (tx, rx) = channel::<Cmd>();
        let handle = app.clone();
        std::thread::Builder::new()
            .name("meow-boss-key".into())
            .spawn(move || worker(handle, rx))
            .ok();
        // 先用默认键注册；前端启动后会用保存的自定义键覆盖
        let (rtx, rrx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
        let _ = tx.send(Cmd::Set {
            shortcut: DEFAULT_SHORTCUT.to_string(),
            reply: rtx,
        });
        let _ = rrx.recv_timeout(std::time::Duration::from_millis(800));
        BossKeyState { tx }
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        BossKeyState { _priv: () }
    }
}

/// 由前端启动/修改偏好时调用，返回是否注册成功（被占用/格式无效会给出原因）。
pub fn set_shortcut(state: &BossKeyState, shortcut: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        let (rtx, rrx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
        state
            .tx
            .send(Cmd::Set {
                shortcut: shortcut.trim().to_string(),
                reply: rtx,
            })
            .map_err(|_| "老板键线程未运行".to_string())?;
        rrx.recv_timeout(std::time::Duration::from_secs(2))
            .map_err(|_| "老板键注册超时".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (state, shortcut);
        Err("当前平台暂不支持系统级全局老板键（仅支持应用内快捷键）".to_string())
    }
}

#[cfg(windows)]
fn notify_frontend(app: &AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval("window.dispatchEvent(new CustomEvent('meow:boss-key'))");
    }
}

#[cfg(windows)]
fn worker(app: AppHandle, rx: std::sync::mpsc::Receiver<Cmd>) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};

    const HOTKEY_ID: i32 = 0x4D45; // 'ME'
    let mut current: Option<(u32, u32)> = None; // (mods, vk)

    loop {
        while let Ok(cmd) = rx.try_recv() {
            match cmd {
                Cmd::Set { shortcut, reply } => {
                    let parsed = parse_shortcut(&shortcut);
                    match parsed {
                        Err(e) => {
                            let _ = reply.send(Err(e));
                        }
                        Ok((mods, vk)) => {
                            let prev = current;
                            unsafe {
                                if current.is_some() {
                                    let _ = UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID);
                                }
                            }
                            current = None;
                            // 先确保消息队列存在，再注册（RegisterHotKey 要求线程消息队列）
                            let mut warm: MSG = unsafe { std::mem::zeroed() };
                            unsafe {
                                PeekMessageW(&mut warm, std::ptr::null_mut(), 0, 0, 0);
                            }
                            let ok = unsafe {
                                RegisterHotKey(std::ptr::null_mut(), HOTKEY_ID, mods | 0x4000, vk)
                            };
                            if ok != 0 {
                                current = Some((mods, vk));
                                let _ = reply.send(Ok(()));
                            } else {
                                // 新键注册失败：尽量把旧键恢复，避免老板键整体失效
                                if let Some((pm, pvk)) = prev {
                                    if unsafe {
                                        RegisterHotKey(std::ptr::null_mut(), HOTKEY_ID, pm | 0x4000, pvk)
                                    } != 0
                                    {
                                        current = Some((pm, pvk));
                                    }
                                }
                                let _ = reply.send(Err(format!(
                                    "老板键 {shortcut} 注册失败：可能已被其他应用占用或格式无效"
                                )));
                            }
                        }
                    }
                }
            }
        }
        // 没有独立 GetMessage 阻塞：15ms 轮询一次消息队列，同时兼顾新的设置命令
        let mut msg: MSG = unsafe { std::mem::zeroed() };
        loop {
            let got = unsafe { PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) };
            if got == 0 {
                break;
            }
            if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID as usize {
                notify_frontend(&app);
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
    }
}

#[cfg(windows)]
fn parse_shortcut(input: &str) -> Result<(u32, u32), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        VK_CONTROL, VK_MENU, VK_SHIFT,
    };
    // 注意：windows-sys 的 MOD_* 常量在 WindowsAndMessaging 下
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_WIN: u32 = 0x0008;
    const VK_LWIN: u32 = 0x5B;

    let raw = input.trim();
    if raw.is_empty() {
        return Err("老板键不能为空".to_string());
    }
    let parts: Vec<&str> = raw.split('+').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return Err("老板键格式无效".to_string());
    }
    let mut mods = 0u32;
    let mut vk = 0u32;
    for (i, part) in parts.iter().enumerate() {
        let lower = part.to_ascii_lowercase();
        let is_mod = matches!(
            lower.as_str(),
            "commandorcontrol"
                | "ctrl"
                | "control"
                | "cmdorctrl"
                | "command"
                | "cmd"
                | "alt"
                | "option"
                | "shift"
                | "super"
                | "win"
                | "meta"
        );
        if is_mod {
            match lower.as_str() {
                "commandorcontrol" | "cmdorctrl" | "command" | "cmd" => {
                    // Windows/Linux: Ctrl；macOS 由前端把显示文案写成 ⌘，注册仅 Windows
                    mods |= MOD_CONTROL;
                }
                "ctrl" | "control" => mods |= MOD_CONTROL,
                "alt" | "option" => mods |= MOD_ALT,
                "shift" => mods |= MOD_SHIFT,
                "super" | "win" | "meta" => mods |= MOD_WIN,
                _ => {}
            }
            continue;
        }
        if i != parts.len() - 1 || vk != 0 {
            return Err("老板键只能包含 1 个主键（例如 CommandOrControl+Alt+B）".to_string());
        }
        vk = parse_key(part)?;
    }
    if mods == 0 {
        return Err("老板键至少需要一个修饰键（Ctrl/Alt/Shift/Win）".to_string());
    }
    if vk == 0 {
        return Err("老板键缺少主键（例如 B、F8）".to_string());
    }
    let _ = (VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN);
    Ok((mods, vk))
}

#[cfg(windows)]
fn parse_key(key: &str) -> Result<u32, String> {
    let k = key.trim();
    if k.len() == 1 {
        let c = k.chars().next().unwrap().to_ascii_uppercase();
        if c.is_ascii_alphanumeric() {
            return Ok(c as u32);
        }
    }
    let lower = k.to_ascii_lowercase();
    let vk = match lower.as_str() {
        "space" => 0x20,
        "enter" | "return" => 0x0D,
        "tab" => 0x09,
        "escape" | "esc" => 0x1B,
        "backspace" => 0x08,
        "delete" | "del" => 0x2E,
        "insert" | "ins" => 0x2D,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" | "pgup" => 0x21,
        "pagedown" | "pgdn" => 0x22,
        "up" => 0x26,
        "down" => 0x28,
        "left" => 0x25,
        "right" => 0x27,
        _ => {
            if let Some(rest) = lower.strip_prefix('f') {
                if let Ok(n) = rest.parse::<u32>() {
                    if (1..=24).contains(&n) {
                        return Ok(0x70 + n - 1);
                    }
                }
            }
            return Err(format!("不支持的老板键主键：{key}"));
        }
    };
    Ok(vk)
}