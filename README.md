<h1 align="center">FPGA Toolkit</h1>

<p align="center">
  <img src="./media/icon.png" alt="FPGA Toolkit extension icon" width="128">
</p>

<p align="center">
A simple VS Code ext to automate the build process of generating a bitstream from a verilog file.
</p>

<p align="center">
  <img src="./media/app-preview.png" alt="FPGA Toolkit dashboard in VS Code" width="420">
</p>

## Requirements

- A [Tang Nano 9K](https://wiki.sipeed.com/hardware/en/tang/Tang-Nano-9K/Nano-9K.html) dev board.
- Connect it to your machine and install its driver using [Zadig](https://zadig.akeo.ie/) on **JTAG Interface 0**.
- [OSS CAD Suite](https://github.com/YosysHQ/oss-cad-suite-build/) build tool.
- Error free verilog (.v) and constraint (.cst) files. *(use [example files](example) if you don't have one)*

## Install the extension

Grab the `.vsix` file from the [latest release](https://github.com/biologyscience/fpga-toolkit/releases/latest)

Then in VS Code, open the Extensions view, select **...** > **Install from VSIX...**, and choose the generated `fpga-toolkit-*.vsix` file.

<!-- ## Example

Try the sample project files: [Verilog source](example/verilog.v) and [constraints](example/constraint.cst). -->

## Use

Open a `.v` or `.cst` file and select the FPGA Toolkit circuit-board icon in the editor title (top righ-), or run **FPGA Toolkit: Launch GUI** from the Command Palette. The dashboard opens beside the file. Opening it from another `.v` or `.cst` reuses the dashboard and updates the selected files.

Choose the folder containing the OSS CAD Suite `environment.bat` using the folder button. The extension remembers this path, as well as the **Flash** and **Watch Files** options, in the current VS Code workspace.

- **Build** synthesizes the chosen Verilog source with Yosys, runs place-and-route with nextpnr-himbaechel, then packs the bitstream with gowin_pack.
- **Build & Upload** performs those build steps and programs the Tang Nano 9K with openFPGALoader. When **Flash** is enabled, the bitstream is written to flash.
- **Soft Reset** runs openFPGALoader with the board reset option.
- **Watch Files** automatically runs Build & Upload when the selected `.v` source or `.cst` constraints file is saved.

Build outputs are written to the project’s `build/` directory. Command output is streamed into the dashboard logs, grouped by phase. Expand or collapse a phase header to show or hide its output.

> [FAQ](media/FAQ.md)
---

## Custom commands

The built-in commands work without configuration. To override them, set `fpgaToolkit.buildCommand`, `fpgaToolkit.buildAndUploadCommand`, or `fpgaToolkit.softResetCommand` in VS Code Settings. Templates support `${projectFolder}`, `${ossCadSuiteFolder}`, `${sourceFile}`, `${constraintFile}`, and `${flash}`; `${flash}` expands to `--write-flash` when enabled.

## Development

Run `npm install` and `npm run compile`, then press **F5** to launch an Extension Development Host. The React dashboard is maintained in `react/` and bundled into the extension during compilation.

To create a local installable package, run `npm run package` and install the generated `.vsix` using **Install from VSIX...** in VS Code.

> ###### Vibed with copilot