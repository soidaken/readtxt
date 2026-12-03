//! Native host utilities for `readtxt`: Windows Named Pipe single-instance IPC,
//! path/URI normalization, encoding-aware I/O, JSON/XML formatting, `mmap` streaming
//! reader, and HKCU Windows Explorer shell integration.

pub mod files;
pub mod fonts;
pub mod format;
pub mod io;
pub mod ipc;
pub mod large;
pub mod markdown;
pub mod session;
pub mod win_shell;

use nsh_core::prelude::*;

pub use files::FileUtils;
pub use fonts::SystemFonts;
pub use format::{FormatOutcome, Formatter};
pub use io::{FileIo, FileStatEntry, LoadedDocument, SavedDocument};
pub use ipc::{PipeLaunch, SingleInstancePipe};
pub use large::{
    LargeFileMeta, LargeFileSession, LargeLine, LargeMatchHit, LargeSearchSummary, LargeSlice,
};
pub use markdown::MarkdownChunker;
pub use session::{SessionPayload, SessionStore, SessionTabPayload};
pub use win_shell::WinShell;

/// Exports native modules and classes to TSX under `import { ... } from "readtxt-native"`.
#[native_module("readtxt-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<FileUtils>()
        .module::<FileIo>()
        .module::<Formatter>()
        .module::<MarkdownChunker>()
        .module::<SessionStore>()
        .module::<SystemFonts>()
        .module::<WinShell>()
        .class::<SingleInstancePipe>()
        .class::<LargeFileSession>();
}
