#[cfg(feature = "desktop")]
pub mod desktop;
pub mod error;
pub mod git;
pub mod history;
pub mod integration;
pub mod inventory;
pub mod models;
#[cfg(feature = "desktop")]
pub mod monitor;
pub mod operations;
mod parallel;
pub mod releases;
pub mod service;
pub mod settings;
pub mod worktrees;
