import * as vscode from 'vscode';
import * as path from 'path';
import { readFileSync } from 'fs';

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
  path?: string;
  flash?: boolean;
  watch?: boolean;
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('fpgaToolkit.openDashboard', () => {
      const panel = vscode.window.createWebviewPanel(
        'fpgaToolkitDashboard',
        'FPGA Toolkit',
        vscode.ViewColumn.One,
        {
          enableScripts: true,
          localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'out', 'react')]
        }
      );

      const state = new Dashboard(context, panel);
      context.subscriptions.push(state);
    })
  );
}

class Dashboard implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly watcherDisposables: vscode.Disposable[] = [];
  private projectFolder: string;
  private ossCadSuiteFolder: string;
  private flashEnabled = false;
  private watchFilesEnabled = false;
  private panelDisposed = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly panel: vscode.WebviewPanel
  ) {
    const config = vscode.workspace.getConfiguration('fpgaToolkit');
    this.projectFolder =
      context.workspaceState.get<string>('projectFolder') ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
      '';
    this.ossCadSuiteFolder =
      context.workspaceState.get<string>('ossCadSuiteFolder') ??
      config.get<string>('ossCadSuitePath', '');

    panel.webview.html = this.getHtml();
    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: WebviewMessage) => {
        void this.handleMessage(message);
      }),
      panel.onDidDispose(() => {
        this.panelDisposed = true;
        this.dispose();
      })
    );
    void this.refreshFiles();
  }

  dispose(): void {
    this.disposeWatchers();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private async handleMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.flashEnabled = Boolean(message.flash);
        this.setWatching(Boolean(message.watch));
        await this.refreshFiles();
        break;
      case 'browseProject':
        await this.browseFolder('Select Project Folder', this.projectFolder, 'project');
        break;
      case 'browseOss':
        await this.browseFolder('Select OSS CAD Suite Folder', this.ossCadSuiteFolder, 'oss');
        break;
      case 'setProjectFolder':
        this.projectFolder = message.path ?? '';
        await this.context.workspaceState.update('projectFolder', this.projectFolder);
        if (this.watchFilesEnabled) {
          this.setWatching(true);
        }
        await this.refreshFiles();
        break;
      case 'watchFiles':
        this.setWatching(Boolean(message.enabled));
        break;
      case 'flash':
        this.flashEnabled = Boolean(message.enabled);
        break;
      case 'softReset':
        this.runConfiguredCommand('softResetCommand', 'Soft Reset');
        break;
      case 'build':
        this.runConfiguredCommand('buildCommand', 'Build');
        break;
      case 'buildAndUpload':
        this.runConfiguredCommand('buildAndUploadCommand', 'Build & Upload');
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

  private async browseFolder(title: string, currentPath: string, kind: 'project' | 'oss'): Promise<void> {
    const defaultUri = currentPath ? vscode.Uri.file(currentPath) : undefined;
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri,
      openLabel: 'Select Folder',
      title
    });
    if (!selected?.[0]) {
      return;
    }

    if (kind === 'project') {
      this.projectFolder = selected[0].fsPath;
      await this.context.workspaceState.update('projectFolder', this.projectFolder);
      if (this.watchFilesEnabled) {
        this.setWatching(true);
      }
    } else {
      this.ossCadSuiteFolder = selected[0].fsPath;
      await this.context.workspaceState.update('ossCadSuiteFolder', this.ossCadSuiteFolder);
    }
    await this.refreshFiles();
  }

  private async refreshFiles(): Promise<void> {
    let sourceFiles: string[] = [];
    let constraintFiles: string[] = [];
    if (this.projectFolder) {
      const root = vscode.Uri.file(this.projectFolder);
      const [sources, constraints] = await Promise.all([
        vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.v'), '**/{.git,node_modules,out}/**', 100),
        vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.cst'), '**/{.git,node_modules,out}/**', 100)
      ]);
      sourceFiles = sources.map(file => file.fsPath);
      constraintFiles = constraints.map(file => file.fsPath);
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
    if (!enabled || !this.projectFolder) {
      return;
    }

    const folder = vscode.Uri.file(this.projectFolder);
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, '**/*.{v,cst}')
    );
    this.watcherDisposables.push(
      watcher,
      watcher.onDidCreate(file => this.fileChanged('Added', file)),
      watcher.onDidChange(file => this.fileChanged('Changed', file)),
      watcher.onDidDelete(file => this.fileChanged('Removed', file))
    );
  }

  private fileChanged(action: string, file: vscode.Uri): void {
    void this.postMessage({
      type: 'log',
      text: `${action}: ${path.basename(file.fsPath)}`
    });
    void this.postMessage({ type: 'fileChange' });
    void this.refreshFiles();
  }

  private disposeWatchers(): void {
    while (this.watcherDisposables.length) {
      this.watcherDisposables.pop()?.dispose();
    }
  }

  private runConfiguredCommand(setting: string, label: string): void {
    const config = vscode.workspace.getConfiguration('fpgaToolkit');
    const template = config.get<string>(setting, '').trim();
    if (!template) {
      void this.postMessage({
        type: 'log',
        text: `${label} command is not configured. Set "fpgaToolkit.${setting}" in Settings.`
      });
      void this.postMessage({ type: 'endProcess' });
      void vscode.window.showWarningMessage(`Configure fpgaToolkit.${setting} to use ${label}.`);
      return;
    }
    if (!this.projectFolder) {
      void vscode.window.showErrorMessage('Select a project folder before starting a build.');
      void this.postMessage({ type: 'endProcess' });
      return;
    }

    void this.refreshFiles().then(async () => {
      const state = await this.getCurrentState();
      const command = this.expandCommand(template, state);
      const terminal = vscode.window.createTerminal({
        name: `FPGA Toolkit: ${label}`,
        cwd: this.projectFolder
      });
      let shellIntegrationStarted = false;
      let fallback: ReturnType<typeof setTimeout> | undefined;
      const startListener = vscode.window.onDidStartTerminalShellExecution(event => {
        if (event.terminal !== terminal) {
          return;
        }
        shellIntegrationStarted = true;
        clearTimeout(fallback);
        void (async () => {
          for await (const output of event.execution.read()) {
            await this.postMessage({ type: 'log', text: output });
          }
        })();
      });
      const endListener = vscode.window.onDidEndTerminalShellExecution(event => {
        if (event.terminal !== terminal) {
          return;
        }
        startListener.dispose();
        endListener.dispose();
        const status = event.exitCode === undefined ? 'unknown' : String(event.exitCode);
        void this.postMessage({ type: 'log', text: `Process exited with code ${status}` });
        void this.postMessage({ type: 'endProcess' });
      });
      this.disposables.push(startListener, endListener);
      fallback = setTimeout(() => {
        if (!shellIntegrationStarted) {
          startListener.dispose();
          endListener.dispose();
          void this.postMessage({
            type: 'log',
            text: 'Shell integration is unavailable; command is running in the terminal.'
          });
          void this.postMessage({ type: 'endProcess' });
        }
      }, 5000);
      terminal.show();
      terminal.sendText(command);
      await this.postMessage({ type: 'log', text: `Started ${label} in ${this.projectFolder}` });
    });
  }

  private async getCurrentState(): Promise<DashboardState> {
    const root = vscode.Uri.file(this.projectFolder);
    const [sources, constraints] = await Promise.all([
      vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.v'), '**/{.git,node_modules,out}/**', 100),
      vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.cst'), '**/{.git,node_modules,out}/**', 100)
    ]);
    return {
      projectFolder: this.projectFolder,
      ossCadSuiteFolder: this.ossCadSuiteFolder,
      sourceFiles: sources.map(file => file.fsPath),
      constraintFiles: constraints.map(file => file.fsPath)
    };
  }

  private expandCommand(template: string, state: DashboardState): string {
    const quote = (value: string): string => `"${value.replace(/"/g, '\\"')}"`;
    const replacements: Record<string, string> = {
      projectFolder: quote(state.projectFolder),
      ossCadSuiteFolder: quote(state.ossCadSuiteFolder),
      sourceFile: state.sourceFiles[0] ? quote(state.sourceFiles[0]) : '',
      constraintFile: state.constraintFiles[0] ? quote(state.constraintFiles[0]) : '',
      flash: this.flashEnabled ? '--flash' : ''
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
