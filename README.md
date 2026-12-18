# FPGA Toolkit

FPGA Toolkit is a VS Code dashboard for a Sipeed Tang Nano 9K FPGA project. It provides folder selection, Verilog and constraint file discovery, optional file watching, build actions, and a log panel.

## Run the extension

1. Open this folder in VS Code.
2. Run `npm install`.
3. Press **F5** to launch the Extension Development Host.
4. Run **FPGA Toolkit: Open Dashboard** from the Command Palette.
5. Select the OSS CAD Suite and project folders with the browse buttons.

The React UI is built into the extension webview during `npm run compile`. The extension detects `.v` and `.cst` files under the selected project folder. **Watch Files** reports file changes and triggers the configured **Build & Upload** command.

## Configure build commands

The extension does not assume a particular FPGA build flow. Configure the shell commands for your toolchain in VS Code Settings:

- `fpgaToolkit.buildCommand`
- `fpgaToolkit.buildAndUploadCommand`
- `fpgaToolkit.softResetCommand`

Commands can use `${projectFolder}` and `${ossCadSuiteFolder}`. Build and upload commands can also use `${sourceFile}` and `${constraintFile}`; the first matching Verilog and constraint file are used. Upload commands can additionally use `${flash}`, which expands to `--flash` when the Flash toggle is enabled and an empty string otherwise. Commands are run in a VS Code terminal with the project folder as its working directory.

Each action button uses its corresponding configured command. Configure a command before using its button. To create an installable extension package, run `npm run package`.
