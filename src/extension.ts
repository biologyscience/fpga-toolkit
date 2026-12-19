import * as vscode from 'vscode';
import * as path from 'path';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { createInterface } from 'readline';
import { existsSync, promises as fs, readFileSync } from 'fs';

interface DashboardState {
  projectFolder: string;
  ossCadSuiteFolder: string;
  sourceFiles: string[];
  constraintFiles: string[];
  flashEnabled?: boolean;
  watchFilesEnabled?: boolean;
}

interface WebviewMessage {
  type: string;
  enabled?: boolean;
  file?: string;
  flash?: boolean;
  watch?: boolean;
}

interface ProjectFiles {
  sourceFiles: vscode.Uri[];
  constraintFiles: vscode.Uri[];
}

export function activate(context: vscode.ExtensionContext): void {
  let dashboard: Dashboard | undefined;
  context.subscriptions.push(
    vscode.commands.registerCommand('fpgaToolkit.openDashboard', async () => {
      const activeFile = vscode.window.activeTextEditor?.document.uri;
      if (dashboard) {
        await dashboard.revealFor(activeFile);
        return;
      }

      const panel = vscode.window.createWebviewPanel(
        'fpgaToolkitDashboard',
        'FPGA Toolkit',
        vscode.ViewColumn.Beside,
        {
          enableScripts: true,
          localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'out', 'react')]
        }
      );

      let state: Dashboard;
      state = new Dashboard(context, panel, activeFile, () => {
        if (dashboard === state) {
          dashboard = undefined;
        }
      });
      dashboard = state;
      context.subscriptions.push(state);
    })
  );
}

class Dashboard implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly watcherDisposables: vscode.Disposable[] = [];
  private projectFolder: string;
  private ossCadSuiteFolder: string;
  private preferredSourceFile: string;
  private preferredConstraintFile: string;
  private flashEnabled: boolean;
  private watchFilesEnabled: boolean;
  private panelDisposed = false;
  private disposed = false;
  private projectUpdateId = 0;
  private activeStep: string | undefined;
  private activeProcess: ChildProcessWithoutNullStreams | undefined;
  private commandProcessReady: Promise<ChildProcessWithoutNullStreams> | undefined;
  private pendingCommand:
    | { marker: string; resolve: (exitCode: number) => void; reject: (error: Error) => void }
    | undefined;
  private commandId = 0;
  private commandQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly panel: vscode.WebviewPanel,
    activeFile: vscode.Uri | undefined,
    private readonly onDispose: () => void
  ) {
    const config = vscode.workspace.getConfiguration('fpgaToolkit');
    this.projectFolder = '';
    this.ossCadSuiteFolder =
      context.workspaceState.get<string>('ossCadSuiteFolder') ??
      config.get<string>('ossCadSuitePath', '');
    this.flashEnabled = context.workspaceState.get<boolean>('flashEnabled') ?? false;
    this.watchFilesEnabled = context.workspaceState.get<boolean>('watchFilesEnabled') ?? false;
    this.preferredSourceFile = '';
    this.preferredConstraintFile = '';

    panel.webview.html = this.getHtml();
    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: WebviewMessage) => {
        void this.handleMessage(message).catch(error => {
          const detail = error instanceof Error ? error.message : String(error);
          void this.postMessage({ type: 'log', text: `${message.type} failed: ${detail}` });
          void vscode.window.showErrorMessage(`FPGA Toolkit failed: ${detail}`);
        });
      }),
      panel.onDidDispose(() => {
        this.panelDisposed = true;
        this.dispose();
      })
    );
    void this.updateProjectFor(activeFile);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.panelDisposed = true;
    this.activeProcess?.stdin.end();
    this.activeProcess = undefined;
    this.commandProcessReady = undefined;
    this.pendingCommand?.reject(new Error('Dashboard was closed.'));
    this.pendingCommand = undefined;
    this.disposeWatchers();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.onDispose();
  }

  async revealFor(activeFile?: vscode.Uri): Promise<void> {
    this.panel.reveal(vscode.ViewColumn.Beside);
    const extension = activeFile ? path.extname(activeFile.fsPath).toLowerCase() : '';
    if (extension === '.v' || extension === '.cst') {
      await this.updateProjectFor(activeFile);
    }
  }

  private async handleMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.setWatching(this.watchFilesEnabled);
        await this.refreshFiles();
        break;
      case 'browseOss':
        await this.browseOssFolder();
        break;
      case 'watchFiles':
        this.setWatching(Boolean(message.enabled));
        await this.context.workspaceState.update('watchFilesEnabled', this.watchFilesEnabled);
        break;
      case 'flash':
        this.flashEnabled = Boolean(message.enabled);
        await this.context.workspaceState.update('flashEnabled', this.flashEnabled);
        break;
      case 'softReset':
        this.queueConfiguredCommand('softResetCommand', 'Soft Reset');
        break;
      case 'build':
        this.queueConfiguredCommand('buildCommand', 'Build');
        break;
      case 'buildAndUpload':
        this.queueConfiguredCommand('buildAndUploadCommand', 'Build & Upload');
        break;
      case 'openFile':
        if (message.file) {
          await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(message.file));
        }
        break;
      case 'help':
        await vscode.env.openExternal(
          vscode.Uri.parse('https://github.com/biologyscience/fpga-toolkit/blob/main/info/GET-STARTED.md#how-to-use')
        );
        break;
      case 'github':
        await vscode.env.openExternal(vscode.Uri.parse('https://github.com/biologyscience/fpga-toolkit'));
        break;
    }
  }

  private async browseOssFolder(): Promise<void> {
    const defaultUri = this.ossCadSuiteFolder ? vscode.Uri.file(this.ossCadSuiteFolder) : undefined;
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri,
      openLabel: 'Select Folder',
      title: 'Select OSS CAD Suite Folder'
    });
    if (!selected?.[0]) {
      return;
    }

    this.ossCadSuiteFolder = selected[0].fsPath;
    await this.context.workspaceState.update('ossCadSuiteFolder', this.ossCadSuiteFolder);
    await this.refreshFiles();
  }

  private async updateProjectFor(activeFile?: vscode.Uri): Promise<void> {
    const extension = activeFile ? path.extname(activeFile.fsPath).toLowerCase() : '';
    this.preferredSourceFile = extension === '.v' ? activeFile?.fsPath ?? '' : '';
    this.preferredConstraintFile = extension === '.cst' ? activeFile?.fsPath ?? '' : '';
    const updateId = ++this.projectUpdateId;
    const projectFolder = await this.inferProjectFolder(activeFile);
    if (this.panelDisposed || updateId !== this.projectUpdateId) {
      return;
    }
    this.projectFolder = projectFolder;
    await this.refreshFiles();
  }

  private async inferProjectFolder(activeFile?: vscode.Uri): Promise<string> {
    const activePath = activeFile?.fsPath;
    const activeExtension = activePath ? path.extname(activePath).toLowerCase() : '';
    const activeFolder =
      activePath && (activeExtension === '.v' || activeExtension === '.cst')
        ? path.dirname(activePath)
        : '';

    if (activeFolder) {
      const activeFiles = await this.findProjectFiles(activeFolder);
      if (activeFiles.sourceFiles.length > 0 && activeFiles.constraintFiles.length > 0) {
        return activeFolder;
      }
    }

    const workspaceFiles = await this.findProjectFiles();
    const constraintFolders = new Set(
      workspaceFiles.constraintFiles.map(file => path.resolve(path.dirname(file.fsPath)))
    );
    const projectFolders = Array.from(new Set(
      workspaceFiles.sourceFiles
        .map(file => path.resolve(path.dirname(file.fsPath)))
        .filter(folder => constraintFolders.has(folder))
    ));

    return projectFolders.length === 1 ? projectFolders[0] : '';
  }

  private async findProjectFiles(folder?: string): Promise<ProjectFiles> {
    const sourcePattern = folder
      ? new vscode.RelativePattern(vscode.Uri.file(folder), '*.v')
      : '**/*.v';
    const constraintPattern = folder
      ? new vscode.RelativePattern(vscode.Uri.file(folder), '*.cst')
      : '**/*.cst';
    const exclude = '**/{.git,node_modules,out,dist}/**';
    const [sourceFiles, constraintFiles] = await Promise.all([
      vscode.workspace.findFiles(sourcePattern, exclude, 1000),
      vscode.workspace.findFiles(constraintPattern, exclude, 1000)
    ]);
    return {
      sourceFiles: sourceFiles.sort((a, b) => a.fsPath.localeCompare(b.fsPath)),
      constraintFiles: constraintFiles.sort((a, b) => a.fsPath.localeCompare(b.fsPath))
    };
  }

  private async refreshFiles(): Promise<void> {
    let sourceFiles: string[] = [];
    let constraintFiles: string[] = [];
    if (this.projectFolder) {
      const files = await this.findProjectFiles(this.projectFolder);
      sourceFiles = files.sourceFiles.map(file => file.fsPath);
      constraintFiles = files.constraintFiles.map(file => file.fsPath);
    }
    await this.postMessage({
      type: 'state',
      state: {
        projectFolder: this.projectFolder,
        ossCadSuiteFolder: this.ossCadSuiteFolder,
        sourceFiles,
        constraintFiles,
        flashEnabled: this.flashEnabled,
        watchFilesEnabled: this.watchFilesEnabled
      } satisfies DashboardState
    });
  }

  private setWatching(enabled: boolean): void {
    this.watchFilesEnabled = enabled;
    this.disposeWatchers();
    if (!enabled) {
      return;
    }

    this.watcherDisposables.push(
      vscode.workspace.onDidSaveTextDocument(document => {
        void this.fileSaved(document);
      })
    );
  }

  private async fileSaved(document: vscode.TextDocument): Promise<void> {
    if (!this.projectFolder) {
      return;
    }

    try {
      const state = await this.getCurrentState();
      const selectedFiles = [
        this.getChosenSourceFile(state),
        this.getChosenConstraintFile(state)
      ].filter((file): file is string => Boolean(file));
      const savedPath = this.normalizePath(document.uri.fsPath);
      if (!selectedFiles.some(file => this.normalizePath(file) === savedPath)) {
        return;
      }

      void this.postMessage({
        type: 'log',
        text: `Saved: ${path.basename(document.uri.fsPath)}`,
        stream: 'info'
      });
      void this.postMessage({ type: 'fileChange' });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      // await this.postMessage({ type: 'log', text: `Watch Files failed: ${detail}`, stream: 'error' });
      void vscode.window.showErrorMessage(`Watch Files failed: ${detail}`);
    }
  }

  private disposeWatchers(): void {
    while (this.watcherDisposables.length) {
      this.watcherDisposables.pop()?.dispose();
    }
  }

  private queueConfiguredCommand(setting: string, label: string): void {
    this.commandQueue = this.commandQueue
      .then(() => this.runConfiguredCommand(setting, label))
      .catch(error => {
        const detail = error instanceof Error ? error.message : String(error);
        if (!this.panelDisposed) {
          // void this.postMessage({ type: 'log', text: `${label} failed: ${detail}`, stream: 'error' });
          void vscode.window.showErrorMessage(`${label} failed: ${detail}`);
        }
      });
  }

  private async runConfiguredCommand(setting: string, label: string): Promise<void> {
    if (this.panelDisposed) {
      return;
    }

    try {
      const config = vscode.workspace.getConfiguration('fpgaToolkit');
      const template = config.get<string>(setting, '').trim();
      if (!this.projectFolder) {
        throw new Error('Open a .v or .cst file from a folder containing both file types before starting a build.');
      }

      await this.refreshFiles();
      const state = await this.getCurrentState();
      if (
        setting !== 'softResetCommand' &&
        (!state.sourceFiles.length || !state.constraintFiles.length)
      ) {
        throw new Error('The active project folder must contain at least one .v file and one .cst file.');
      }

      const command = template
        ? this.expandCommand(template, state)
        : await this.createDefaultCommand(setting, state);
      await this.postMessage({ type: 'startProcess' });
      this.activeStep = undefined;
      const exitCode = await this.executeCommand(command);
      if (exitCode !== 0) {
        if (this.activeStep) {
          await this.postMessage({ type: 'step', stage: this.activeStep, phase: 'failed' });
          this.activeStep = undefined;
        }
        throw new Error(`Command exited with code ${exitCode}.`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (!this.panelDisposed) {
        // await this.postMessage({ type: 'log', text: `${label} failed: ${detail}`, stream: 'error' });
        void vscode.window.showErrorMessage(`${label} failed: ${detail}`);
      }
    } finally {
      this.activeStep = undefined;
      await this.postMessage({ type: 'endProcess' });
    }
  }

  private executeCommand(command: string): Promise<number> {
    return this.getCommandProcess().then(child => new Promise<number>((resolve, reject) => {
      const marker = `__FPGA_TOOLKIT_DONE_${++this.commandId}__`;
      this.pendingCommand = { marker, resolve, reject };
      const workingDirectory = this.projectFolder.replace(/"/g, '""');
      child.stdin.write(
        `cd /d "${workingDirectory}"\r\n${command}\r\necho ${marker}:%errorlevel%\r\n`,
        error => {
          if (error && this.pendingCommand?.marker === marker) {
            this.pendingCommand = undefined;
            reject(error);
          }
        }
      );
    }));
  }

  private getCommandProcess(): Promise<ChildProcessWithoutNullStreams> {
    if (this.activeProcess && this.commandProcessReady) {
      return this.commandProcessReady;
    }

    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/q'], {
      cwd: this.projectFolder,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    this.activeProcess = child;

    const readyMarker = `__FPGA_TOOLKIT_READY_${Date.now()}_${++this.commandId}__`;
    let ready = false;
    let resolveReady!: (process: ChildProcessWithoutNullStreams) => void;
    let rejectReady!: (error: Error) => void;
    const startup = new Promise<ChildProcessWithoutNullStreams>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    this.commandProcessReady = startup;

    const stdout = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const stderr = createInterface({ input: child.stderr, crlfDelay: Infinity });
    stdout.on('line', line => {
      if (!ready) {
        if (line.includes(readyMarker)) {
          ready = true;
          resolveReady(child);
        }
        return;
      }

      const pending = this.pendingCommand;
      const markerIndex = pending ? line.indexOf(`${pending.marker}:`) : -1;
      if (pending && markerIndex >= 0) {
        const exitCode = Number(line.slice(markerIndex + pending.marker.length + 1).trim());
        this.pendingCommand = undefined;
        pending.resolve(Number.isFinite(exitCode) ? exitCode : 1);
        return;
      }
      this.postCommandOutput(line, 'stdout');
    });
    stderr.on('line', line => {
      this.postCommandOutput(line, 'stderr');
    });

    child.once('error', error => {
      if (this.activeProcess === child) {
        this.activeProcess = undefined;
        this.commandProcessReady = undefined;
      }
      if (!ready) {
        rejectReady(error);
      }
      this.pendingCommand?.reject(error);
      this.pendingCommand = undefined;
    });
    child.once('close', code => {
      const error = new Error(`Command shell exited with code ${code ?? 'unknown'}.`);
      if (this.activeProcess === child) {
        this.activeProcess = undefined;
        this.commandProcessReady = undefined;
      }
      if (!ready) {
        rejectReady(error);
      }
      this.pendingCommand?.reject(error);
      this.pendingCommand = undefined;
    });

    child.stdin.write(`@echo off\r\nprompt $S\r\necho ${readyMarker}\r\n`);
    return startup;
  }

  private postCommandOutput(line: string, stream: 'stdout' | 'stderr'): void {
    const marker = line.trim().match(/^__FPGA_TOOLKIT_STEP__:([a-z-]+):(start|done)$/);
    if (marker) {
      const [, stage, phase] = marker;
      this.activeStep = phase === 'start' ? stage : undefined;
      void this.postMessage({
        type: 'step',
        stage,
        phase: phase === 'start' ? 'running' : 'done'
      });
      return;
    }

    void this.postMessage({
      type: 'log',
      text: line,
      stream,
      stage: this.activeStep
    });
  }

  private async createDefaultCommand(setting: string, state: DashboardState): Promise<string> {
    const environmentScript = path.join(this.ossCadSuiteFolder, 'environment.bat');
    if (!this.ossCadSuiteFolder || !existsSync(environmentScript)) {
      throw new Error('Select an OSS CAD Suite folder that contains environment.bat.');
    }

    const outputFolder = path.join(this.projectFolder, 'build');
    if (setting === 'softResetCommand') {
      return [
        `call ${this.quoteCmdPath(environmentScript)}`,
        this.withStep('reset', 'openFPGALoader -b tangnano9k --reset')
      ].join(' && ');
    }

    await fs.mkdir(outputFolder, { recursive: true });

    const sourceFile = this.getChosenSourceFile(state);
    if (!sourceFile) {
      throw new Error('No Verilog source file is available for this project.');
    }
    const constraints = this.getChosenConstraintFile(state);
    if (!constraints) {
      throw new Error('No constraints file is available for this project.');
    }
    const commands = [
      `call ${this.quoteCmdPath(environmentScript)}`,
      this.withStep('synth', `yosys -p "synth_gowin -json build/synth.json" ${this.quoteCmdPath(sourceFile)}`),
      this.withStep('pnr', `nextpnr-himbaechel --write build/pnr.json --device GW1NR-LV9QN88PC6/I5 --json build/synth.json --vopt ${this.quoteCmdPath(`cst=${constraints}`)} --vopt family=GW1N-9C`),
      this.withStep('bitstream', 'gowin_pack -d GW1N-9C -o build/stream.fs build/pnr.json')
    ];

    if (setting === 'buildAndUploadCommand') {
      const flash = this.flashEnabled ? '--write-flash ' : '';
      commands.push(this.withStep('upload', `openFPGALoader -b tangnano9k ${flash}build/stream.fs`));
    }

    return commands.join(' && ');
  }

  private withStep(stage: string, command: string): string {
    return [
      `echo __FPGA_TOOLKIT_STEP__:${stage}:start`,
      command,
      `echo __FPGA_TOOLKIT_STEP__:${stage}:done`
    ].join(' && ');
  }

  private getChosenSourceFile(state: DashboardState): string | undefined {
    return state.sourceFiles.includes(this.preferredSourceFile)
      ? this.preferredSourceFile
      : state.sourceFiles[0];
  }

  private getChosenConstraintFile(state: DashboardState): string | undefined {
    return state.constraintFiles.includes(this.preferredConstraintFile)
      ? this.preferredConstraintFile
      : state.constraintFiles[0];
  }

  private normalizePath(file: string): string {
    const resolved = path.resolve(file);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }

  private quoteCmdPath(value: string): string {
    return `"${value}"`;
  }

  private async getCurrentState(): Promise<DashboardState> {
    const files = await this.findProjectFiles(this.projectFolder);
    return {
      projectFolder: this.projectFolder,
      ossCadSuiteFolder: this.ossCadSuiteFolder,
      sourceFiles: files.sourceFiles.map(file => file.fsPath),
      constraintFiles: files.constraintFiles.map(file => file.fsPath)
    };
  }

  private expandCommand(template: string, state: DashboardState): string {
    const quote = (value: string): string => `"${value.replace(/"/g, '\\"')}"`;
    const sourceFile = this.getChosenSourceFile(state);
    const constraintFile = this.getChosenConstraintFile(state);
    const replacements: Record<string, string> = {
      projectFolder: quote(state.projectFolder),
      ossCadSuiteFolder: quote(state.ossCadSuiteFolder),
      sourceFile: sourceFile ? quote(sourceFile) : '',
      constraintFile: constraintFile ? quote(constraintFile) : '',
      flash: this.flashEnabled ? '--write-flash' : ''
    };
    return template.replace(/\$\{(projectFolder|ossCadSuiteFolder|sourceFile|constraintFile|flash)\}/g, (_match, key: string) => replacements[key]);
  }

  private async postMessage(message: unknown): Promise<void> {
    if (!this.panelDisposed) {
      await this.panel.webview.postMessage(message);
    }
  }

  private getHtml(): string {
    const webview = this.panel.webview;
    const nonce = getNonce();
    const reactOutput = vscode.Uri.joinPath(this.context.extensionUri, 'out', 'react');
    let html = readFileSync(vscode.Uri.joinPath(reactOutput, 'index.html').fsPath, 'utf8');
    const resourcePattern = /(src|href)="\.\/([^"]+)"/g;
    html = html.replace(resourcePattern, (_match, attribute: string, relativePath: string) => {
      const resource = vscode.Uri.joinPath(reactOutput, ...relativePath.split('/'));
      return `${attribute}="${webview.asWebviewUri(resource)}"`;
    });

    if (!/<script\b[^>]*\bsrc=/.test(html) || !/<link\b[^>]*\bhref=/.test(html)) {
      throw new Error('React build output must include a script and stylesheet in its index.html.');
    }

    html = html.replace('<head>', `<head>
  <meta name="csp-nonce" content="${nonce}">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}' ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource};">`);
    html = html.replace(/<script\b/, `<script nonce="${nonce}"`);

    return html;
  }
}

function getNonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 32 }, () => alphabet.charAt(Math.floor(Math.random() * alphabet.length))).join('');
}

export function deactivate(): void {}
