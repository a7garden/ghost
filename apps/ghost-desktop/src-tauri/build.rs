fn main() {
    println!("cargo:rerun-if-env-changed=GHOST_CEF_SDK");
    println!("cargo:rustc-check-cfg=cfg(embedded_chromium)");
    if let Some(sdk) = std::env::var_os("GHOST_CEF_SDK") {
        println!("cargo:rerun-if-changed=cef/panel.mm");
        println!("cargo:rerun-if-changed=cef/message_pump.h");
        println!("cargo:rustc-cfg=embedded_chromium");
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("probe.o");
        assert!(std::process::Command::new("clang++")
            .args([
                "-std=c++20",
                "-DCEF_API_VERSION=15600",
                "-c",
                "cef/panel.mm",
                "-I"
            ])
            .arg(sdk)
            .arg("-o")
            .arg(&out)
            .status()
            .unwrap()
            .success());
        println!("cargo:rustc-link-arg-bin=ghost-desktop={}", out.display());
        println!("cargo:rustc-link-arg-bin=ghost-desktop=-lc++");
    }
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "drag_window",
            "open_external_url",
            "browser_tab",
            "pick_folder",
            "open_project_tab_window",
            "close_project_tab_window",
            "focus_project_workspace",
            "shell_version",
            "shell_update_check",
            "shell_update_install",
            "companion_set",
            "companion_enabled",
            "companion_reset_position",
            "companion_resize",
            "companion_anchor",
            "toggle_overlay",
            "focus_main",
            "companion_menu",
            "companion_drag",
        ]),
    ))
    .expect("failed to run the Tauri build script");
}
