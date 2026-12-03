//! Windows Named Pipe single-instance IPC (`\\.\pipe\readtxt_single_instance`).

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::thread::JoinHandle;

use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, mpsc};

/// Default Win32 Named Pipe endpoint specified in DESIGN.md.
pub const DEFAULT_PIPE_NAME: &str = r"\\.\pipe\readtxt_single_instance";

/// Payload received when another instance or shell verb forwards files to `readtxt`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsObject)]
pub struct PipeLaunch {
    /// Working directory of the launching process.
    pub cwd: String,
    /// Raw file paths or URIs requested to open.
    pub files: Vec<String>,
}

/// Primary-instance Named Pipe listener (`\\.\pipe\readtxt_single_instance`).
#[class]
pub struct SingleInstancePipe {
    pipe_name: String,
    running: Arc<AtomicBool>,
    stop_requested: Arc<AtomicBool>,
    tx: Option<mpsc::UnboundedSender<PipeLaunch>>,
    rx: Arc<Mutex<mpsc::UnboundedReceiver<PipeLaunch>>>,
    worker: Option<JoinHandle<()>>,
}

#[class]
impl SingleInstancePipe {
    /// Creates a new pipe listener targeting `pipeName` (defaults to `\\.\pipe\readtxt_single_instance`).
    pub fn new(pipe_name: Option<String>) -> Self {
        let (tx, rx) = mpsc::unbounded_channel();
        SingleInstancePipe {
            pipe_name: pipe_name
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| DEFAULT_PIPE_NAME.to_owned()),
            running: Arc::new(AtomicBool::new(false)),
            stop_requested: Arc::new(AtomicBool::new(false)),
            tx: Some(tx),
            rx: Arc::new(Mutex::new(rx)),
            worker: None,
        }
    }

    /// Pipe endpoint path.
    #[getter]
    pub fn pipe_name(&self) -> String {
        self.pipe_name.clone()
    }

    /// Whether the pipe server thread is currently active.
    #[getter]
    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    /// Starts listening for secondary-instance payloads on the Windows Named Pipe.
    /// Returns `true` if started or already running, `false` if another process already owns it or OS unsupported.
    pub fn start(&mut self) -> bool {
        if self.running.load(Ordering::SeqCst) {
            return true;
        }
        let Some(tx) = self.tx.clone() else {
            return false;
        };

        self.stop_requested.store(false, Ordering::SeqCst);
        let pipe_name = self.pipe_name.clone();
        let running = self.running.clone();
        let stop_requested = self.stop_requested.clone();

        #[cfg(windows)]
        {
            match spawn_windows_pipe_server(pipe_name, running, stop_requested, tx) {
                Some(handle) => {
                    self.worker = Some(handle);
                    true
                }
                None => false,
            }
        }

        #[cfg(not(windows))]
        {
            let _ = (pipe_name, running, stop_requested, tx);
            false
        }
    }

    /// Stops the Named Pipe server thread and wakes any pending `nextLaunch()` call.
    pub fn stop(&mut self) {
        self.stop_requested.store(true, Ordering::SeqCst);
        self.running.store(false, Ordering::SeqCst);
        #[cfg(windows)]
        {
            wake_windows_pipe(&self.pipe_name);
        }
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
        self.tx.take();
    }

    /// Awaits the next launch payload delivered over the Named Pipe, or `null` once stopped.
    pub async fn next_launch(this: Instance<Self>) -> Option<PipeLaunch> {
        let rx = this.with(|pipe| pipe.rx.clone());
        let mut guard = rx.lock().await;
        guard.recv().await
    }

    /// Forwards `{ cwd, files }` as JSON to an active Named Pipe server. Returns `true` on success.
    pub fn send_to(files: Vec<String>, cwd: Option<String>, pipe_name: Option<String>) -> bool {
        let target = pipe_name
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| DEFAULT_PIPE_NAME.to_owned());
        let payload = PipeLaunch {
            cwd: cwd.unwrap_or_default(),
            files,
        };
        send_payload(&target, &payload)
    }
}

impl Drop for SingleInstancePipe {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Parses a newline-delimited JSON launch frame from a secondary instance.
pub fn parse_launch_payload(raw: &str) -> Option<PipeLaunch> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    serde_json::from_str::<PipeLaunch>(trimmed)
        .ok()
        .filter(|launch| !launch.files.is_empty() || !launch.cwd.is_empty())
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

#[cfg(windows)]
fn create_pipe_instance(wide_name: &[u16], first: bool) -> isize {
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_INBOUND,
    };
    use windows_sys::Win32::System::Pipes::{
        CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE, PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
    };

    let open_mode = if first {
        PIPE_ACCESS_INBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE
    } else {
        PIPE_ACCESS_INBOUND
    };

    let handle = unsafe {
        CreateNamedPipeW(
            wide_name.as_ptr(),
            open_mode,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            PIPE_UNLIMITED_INSTANCES,
            4096,
            65536,
            0,
            std::ptr::null(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        INVALID_HANDLE_VALUE as isize
    } else {
        handle as isize
    }
}

#[cfg(windows)]
fn spawn_windows_pipe_server(
    pipe_name: String,
    running: Arc<AtomicBool>,
    stop_requested: Arc<AtomicBool>,
    tx: mpsc::UnboundedSender<PipeLaunch>,
) -> Option<JoinHandle<()>> {
    use std::sync::mpsc as std_mpsc;
    use windows_sys::Win32::Foundation::{
        CloseHandle, ERROR_BROKEN_PIPE, ERROR_MORE_DATA, ERROR_PIPE_CONNECTED, GetLastError,
        HANDLE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::ReadFile;
    use windows_sys::Win32::System::Pipes::{ConnectNamedPipe, DisconnectNamedPipe};

    let (ready_tx, ready_rx) = std_mpsc::sync_channel::<bool>(1);

    let handle = std::thread::Builder::new()
        .name("readtxt-pipe-server".to_owned())
        .spawn(move || {
            let wide_name = to_wide_null(&pipe_name);
            let mut pipe_handle = create_pipe_instance(&wide_name, true);
            if pipe_handle == INVALID_HANDLE_VALUE as isize {
                let _ = ready_tx.send(false);
                return;
            }

            running.store(true, Ordering::SeqCst);
            let _ = ready_tx.send(true);

            loop {
                if stop_requested.load(Ordering::SeqCst) {
                    unsafe {
                        CloseHandle(pipe_handle as HANDLE);
                    }
                    break;
                }

                let connected =
                    unsafe { ConnectNamedPipe(pipe_handle as HANDLE, std::ptr::null_mut()) };
                let ok = connected != 0 || unsafe { GetLastError() } == ERROR_PIPE_CONNECTED;

                if stop_requested.load(Ordering::SeqCst) {
                    unsafe {
                        DisconnectNamedPipe(pipe_handle as HANDLE);
                        CloseHandle(pipe_handle as HANDLE);
                    }
                    break;
                }

                if ok {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 4096];
                    loop {
                        let mut bytes_read: u32 = 0;
                        let read_ok = unsafe {
                            ReadFile(
                                pipe_handle as HANDLE,
                                chunk.as_mut_ptr(),
                                chunk.len() as u32,
                                &mut bytes_read,
                                std::ptr::null_mut(),
                            )
                        };
                        if bytes_read > 0 {
                            buf.extend_from_slice(&chunk[..bytes_read as usize]);
                        }
                        if read_ok != 0 {
                            if bytes_read == 0 {
                                break;
                            }
                            continue;
                        }
                        let err = unsafe { GetLastError() };
                        if err == ERROR_MORE_DATA {
                            continue;
                        }
                        if err == ERROR_BROKEN_PIPE {
                            break;
                        }
                        break;
                    }

                    if let Ok(text) = std::str::from_utf8(&buf) {
                        for line in text.lines() {
                            if let Some(launch) = parse_launch_payload(line) {
                                let _ = tx.send(launch);
                            }
                        }
                    }

                    unsafe {
                        DisconnectNamedPipe(pipe_handle as HANDLE);
                    }
                } else {
                    unsafe {
                        CloseHandle(pipe_handle as HANDLE);
                    }
                    pipe_handle = create_pipe_instance(&wide_name, false);
                    if pipe_handle == INVALID_HANDLE_VALUE as isize {
                        break;
                    }
                }
            }

            running.store(false, Ordering::SeqCst);
        })
        .ok()?;

    match ready_rx.recv() {
        Ok(true) => Some(handle),
        _ => {
            let _ = handle.join();
            None
        }
    }
}

#[cfg(windows)]
fn wake_windows_pipe(pipe_name: &str) {
    use windows_sys::Win32::Foundation::{CloseHandle, GENERIC_WRITE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FILE_ATTRIBUTE_NORMAL, OPEN_EXISTING,
    };

    let wide = to_wide_null(pipe_name);
    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            GENERIC_WRITE,
            0,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            std::ptr::null_mut(),
        )
    };
    if handle != INVALID_HANDLE_VALUE {
        unsafe {
            CloseHandle(handle);
        }
    }
}

#[cfg(windows)]
pub fn send_payload(pipe_name: &str, payload: &PipeLaunch) -> bool {
    use windows_sys::Win32::Foundation::{
        CloseHandle, ERROR_PIPE_BUSY, GENERIC_WRITE, GetLastError, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FILE_ATTRIBUTE_NORMAL, FlushFileBuffers, OPEN_EXISTING, WriteFile,
    };
    use windows_sys::Win32::System::Pipes::WaitNamedPipeW;

    let Ok(mut line) = serde_json::to_string(payload) else {
        return false;
    };
    line.push('\n');

    let wide = to_wide_null(pipe_name);
    let mut handle = INVALID_HANDLE_VALUE;

    for _attempt in 0..5 {
        handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                GENERIC_WRITE,
                0,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL,
                std::ptr::null_mut(),
            )
        };
        if handle != INVALID_HANDLE_VALUE {
            break;
        }
        if unsafe { GetLastError() } == ERROR_PIPE_BUSY {
            unsafe {
                WaitNamedPipeW(wide.as_ptr(), 250);
            }
        } else {
            return false;
        }
    }

    if handle == INVALID_HANDLE_VALUE {
        return false;
    }

    let bytes = line.as_bytes();
    let mut written: u32 = 0;
    let ok = unsafe {
        WriteFile(
            handle,
            bytes.as_ptr(),
            bytes.len() as u32,
            &mut written,
            std::ptr::null_mut(),
        )
    };
    unsafe {
        FlushFileBuffers(handle);
        CloseHandle(handle);
    }
    ok != 0 && written as usize == bytes.len()
}

#[cfg(not(windows))]
pub fn send_payload(_pipe_name: &str, _payload: &PipeLaunch) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_launch_payload_validates_and_trims() {
        let json = r#"  {"cwd":"E:\\logs","files":["app.log"]}  "#;
        let parsed = parse_launch_payload(json).expect("valid launch payload");
        assert_eq!(parsed.cwd, r"E:\logs");
        assert_eq!(parsed.files, vec!["app.log"]);
        assert!(parse_launch_payload("   ").is_none());
        assert!(parse_launch_payload(r#"{"cwd":"","files":[]}"#).is_none());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn named_pipe_roundtrip_delivers_launch_payload() {
        let unique = format!(
            r"\\.\pipe\readtxt_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(1)
        );

        let mut pipe = SingleInstancePipe::new(Some(unique.clone()));
        assert!(pipe.start(), "expected test pipe server to start");
        assert!(pipe.is_running());

        let rx = pipe.rx.clone();
        let sent = SingleInstancePipe::send_to(
            vec![r"e:\readtxt\DESIGN.md".to_owned()],
            Some(r"e:\readtxt".to_owned()),
            Some(unique.clone()),
        );
        assert!(sent, "expected client write to test pipe to succeed");

        let received = {
            let mut guard = rx.lock().await;
            guard.recv().await.expect("expected PipeLaunch from server")
        };
        assert_eq!(received.cwd, r"e:\readtxt");
        assert_eq!(received.files, vec![r"e:\readtxt\DESIGN.md"]);

        pipe.stop();
        assert!(!pipe.is_running());
    }
}
