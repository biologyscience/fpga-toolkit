# FPGA Toolkit

FPGA Toolkit is a VS Code dashboard for a Sipeed Tang Nano 9K FPGA project. It provides folder selection, Verilog and constraint file discovery, optional file watching, build actions, and a log panel.

## Run the extension

1. Open this folder in VS Code.
2. Run `npm install`.
3. Press **F5** to launch the Extension Development Host.
4. Open a `.v` or `.cst` file and click the FPGA Toolkit icon in the editor title bar, or run **FPGA Toolkit: Open Dashboard** from the Command Palette.
5. Select the OSS CAD Suite folder. The project is inferred from a directory containing both a `.v` and a `.cst` file.

The React UI is built into the extension webview during `npm run compile`. There is one dashboard per VS Code window; opening it from another `.v` or `.cst` reuses the dashboard and updates its selected project files. The OSS CAD Suite folder and **Flash**/**Watch Files** toggle choices persist across dashboard closures in that VS Code window. One hidden command shell is reused for its button actions, and stdout/stderr stream into the dashboard log without opening a terminal window. **Watch Files** triggers **Build & Upload** whenever the chosen Verilog or constraints file is saved.

## Build and upload

The extension uses the OSS CAD Suite folder selected in the UI and runs its `environment.bat`, `yosys`, `nextpnr-himbaechel`, and `gowin_pack` tools. The active `.v` or `.cst` file is used when available; otherwise the first matching file is chosen. Build runs `yosys -p "synth_gowin -json build/synth.json" <source>`, `nextpnr-himbaechel` to produce `build/pnr.json`, then `gowin_pack` to produce `build/stream.fs`.

Build files are written to `build/` inside the project folder. **Build & Upload** runs the build and then `openFPGALoader -b tangnano9k build/stream.fs`; with **Flash** enabled, `--write-flash` is added to that upload command. **Soft Reset** runs `openFPGALoader -b tangnano9k --reset`.

## Custom commands

The built-in commands work without configuration. To override them, set `fpgaToolkit.buildCommand`, `fpgaToolkit.buildAndUploadCommand`, or `fpgaToolkit.softResetCommand` in Settings. Templates support `${projectFolder}`, `${ossCadSuiteFolder}`, `${sourceFile}`, `${constraintFile}`, and `${flash}`; `${flash}` expands to `--write-flash` when enabled.

To create an installable extension package, run `npm run package`.
