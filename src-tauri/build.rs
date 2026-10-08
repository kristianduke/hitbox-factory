fn main() {
    // Test executables link Tauri too, but unlike the app they get no Windows
    // application manifest — so the Common Controls v6 DLL Tauri imports from
    // isn't loaded, and every test binary dies at launch with
    // STATUS_ENTRYPOINT_NOT_FOUND. Embed the dependency into test builds only;
    // the app's own manifest comes from tauri-build below.
    #[cfg(windows)]
    {
        println!("cargo:rustc-link-arg-tests=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-tests=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
        );
    }
    tauri_build::build()
}
