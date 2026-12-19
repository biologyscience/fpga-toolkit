import ReactDOM from 'react-dom/client';
import { StrictMode, forwardRef, useEffect, useState, useRef } from 'react';
import createCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { LaunchRounded } from '@mui/icons-material';

import './scss/customClasses.scss';
import './scss/customVariables.scss';
import './scss/styles.scss';

const vscode = acquireVsCodeApi();
const nonce = document.querySelector('meta[name="csp-nonce"]').content;
const emotionCache = createCache({ key: 'fpga', nonce });
// const stepLabels = {
//     synth: 'SYNTHESIS / YOSYS',
//     pnr: 'PLACE & ROUTE / NEXTPNR',
//     bitstream: 'BITSTREAM / GOWIN_PACK',
//     upload: 'UPLOAD / OPENFPGALOADER',
//     reset: 'SOFT RESET / OPENFPGALOADER'
// };
const stepLabels = {
    synth: ['SYNTHESIS', 'yosys'],
    pnr: ['PLACE & ROUTE', 'nextpnr-himbaechel'],
    bitstream: ['BITSTREAM', 'gowin_pack'],
    upload: ['UPLOAD', 'openFPGALoader'],
    reset: ['SOFT RESET', 'openFPGALoader']
};

function ROW({ className, children, ...rest }) {
    return (
        <div className={className === undefined ? 'flexROW' : `flexROW ${className}`} {...rest}>
            {children}
        </div>
    )
}

const COL = forwardRef(function COL({ className, children, ...rest }, ref) {
    return (
        <div ref={ref} className={className === undefined ? 'flexCOL' : `flexCOL ${className}`} {...rest}>
            {children}
        </div>
    )
});

function Main() {
    const [loader, setLoader] = useState(false);
    const [OSSCADSuiteFolder, setOSSCADSuiteFolder] = useState('');
    const [verilogFile, setVerilogFile] = useState('');
    const [cstFile, setCstFile] = useState('');
    const [flash, setFlash] = useState(false);
    const [watch, setWatch] = useState(false);
    const [logs, setLogs] = useState([]);
    const logsWrapper = useRef();
    const watchRef = useRef(watch);

    useEffect(() => {
        watchRef.current = watch;
    }, [watch]);

    useEffect(() => {
        logsWrapper.current.scrollTop = logsWrapper.current.scrollHeight;
    }, [logs]);

    useEffect(() => {
        const handleMessage = (event) => {
            const message = event.data;
            if (message.type === 'state') {
                const state = message.state;
                setOSSCADSuiteFolder(state.ossCadSuiteFolder || '');
                setVerilogFile((state.sourceFiles || []).map(fileName).join(', '));
                setCstFile((state.constraintFiles || []).map(fileName).join(', '));
                setFlash(Boolean(state.flashEnabled));
                setWatch(Boolean(state.watchFilesEnabled));
            } else if (message.type === 'log') {
                const stream = /\b(error|failed|fatal)\b/i.test(message.text) ? 'error' :
                    /\bwarning\b/i.test(message.text) ? 'warning' : message.stream || 'output';
                const line = {
                    kind: 'line',
                    text: message.text,
                    stream,
                    stage: message.stage
                };
                setLogs((current) => {
                    if (message.stage) {
                        for (let cursor = current.length - 1; cursor >= 0; cursor -= 1) {
                            const entry = current[cursor];
                            if (
                                entry.kind === 'step' &&
                                entry.stage === message.stage &&
                                entry.phase === 'running'
                            ) {
                                const next = [...current];
                                next[cursor] = { ...entry, entries: [...entry.entries, line] };
                                return next;
                            }
                        }
                    }
                    return [...current, line];
                });
            } else if (message.type === 'step') {
                setLogs((current) => {
                    if (message.phase === 'running') {
                        return [...current, {
                            kind: 'step',
                            stage: message.stage,
                            phase: 'running',
                            expanded: false,
                            entries: []
                        }];
                    }
                    let index = -1;
                    for (let cursor = current.length - 1; cursor >= 0; cursor -= 1) {
                        const entry = current[cursor];
                        if (
                            entry.kind === 'step' &&
                            entry.stage === message.stage &&
                            entry.phase === 'running'
                        ) {
                            index = cursor;
                            break;
                        }
                    }
                    if (index < 0) {
                        return [...current, {
                            kind: 'step',
                            stage: message.stage,
                            phase: message.phase,
                            expanded: false,
                            entries: []
                        }];
                    }
                    const next = [...current];
                    next[index] = { ...next[index], phase: message.phase };
                    return next;
                });
            } else if (message.type === 'fileChange' && watchRef.current) {
                setLoader(true);
                vscode.postMessage({ type: 'buildAndUpload' });
            } else if (message.type === 'startProcess') {
                setLoader(true);
            } else if (message.type === 'endProcess') {
                setLoader(false);
            }
        };
    
        window.addEventListener('message', handleMessage);
        vscode.postMessage({ type: 'ready', flash, watch });
        return () => window.removeEventListener('message', handleMessage);
    }, []);

    const startAction = (type) => {
        setLoader(true);
        vscode.postMessage({ type });
    };

    const toggleStep = (index) => {
        setLogs((current) => current.map((entry, entryIndex) =>
            entryIndex === index && entry.kind === 'step'
                ? { ...entry, expanded: !entry.expanded }
                : entry
        ));
    };

    return (
        <COL className={'main'}>
            <ROW className={'folder'}>
                <span>OSS CAD Suite Folder</span>
                <input disabled value={OSSCADSuiteFolder} readOnly/>
                <button onClick={() => vscode.postMessage({ type: 'browseOss' })}><LaunchRounded/></button>
            </ROW>
            <ROW className={'files'}>
                <COL className={`type ${verilogFile?.length > 0 ? 'green' : 'red'}`}>
                    <span className='format'>.v</span>
                    {/* <span className='overflowPrevent'>file.v</span> */}
                    <span className='overflowPrevent'>{verilogFile}</span>
                </COL>
                {/* <div className={`loader ${loader ? 'show' : null}`}/> */}
                <COL className={`type ${cstFile?.length > 0 ? 'green' : 'red'}`}>
                    <span className='format'>.cst</span>
                    <span className='overflowPrevent'>{cstFile}</span>
                    {/* <span className='overflowPrevent'>file.cst</span> */}
                </COL>
            </ROW>
            <ROW className={'exec'}>
                <button onClick={() => vscode.postMessage({ type: 'softReset' })}>Soft Reset</button>
                <button onClick={() => startAction('build')}>Build</button>
                <button onClick={() => startAction('buildAndUpload')}>Build & Upload</button>
            </ROW>
            <ROW className={'options'}>
                <ROW className={'option'}>
                    <input type='checkbox' checked={flash} onChange={({target}) => {
                        setFlash(target.checked);
                        vscode.postMessage({ type: 'flash', enabled: target.checked });
                    }}/>
                    <span>Flash</span>
                </ROW>
                <ROW className={'option'}>
                    <input type='checkbox' checked={watch} onChange={({target}) => {
                        setWatch(target.checked);
                        vscode.postMessage({ type: 'watchFiles', enabled: target.checked });
                    }}/>
                    <span>Watch Files</span>
                </ROW>
                <ROW className={'option'}>
                    <button onClick={() => setLogs([])}>Clear Logs</button>
                </ROW>
            </ROW>
            <COL className={'logs'}>
                {/* <span className='title'>Logs</span> */}
                <COL ref={logsWrapper} className={'wrapper'}>
                    {logs.map((entry, i) => entry.kind === 'step'
                        ? <div key={i} className='log-group'>
                            <button
                                type='button'
                                className={`log-step ${entry.phase} ${entry.expanded ? 'expanded' : 'collapsed'}`}
                                aria-expanded={entry.expanded}
                                aria-label={`${entry.expanded ? 'Collapse' : 'Expand'} ${stepLabels[entry.stage][0] || entry.stage} log`}
                                onClick={() => toggleStep(i)}
                            >
                                {/* <span>{stepLabels[entry.stage] || entry.stage}</span> */}
                                <ROW style={{gap: '.3em', alignItems: 'baseline'}}>
                                    <span>{stepLabels[entry.stage][0]}</span>
                                    |
                                    <span style={{fontFamily: 'Consolas', fontSize: '.85em'}}>{stepLabels[entry.stage][1]}</span>
                                </ROW>
                                <span className='log-step-status'>
                                    {entry.phase === 'running' ? 'RUNNING' :
                                        entry.phase === 'done' ? 'DONE' : 'FAILED'}
                                </span>
                                {entry.phase === 'running' &&
                                    <span className='log-step-spinner' aria-hidden='true'/>}
                                <span className='log-step-chevron'/>
                            </button>
                            {entry.expanded && <div className='log-step-output'>
                                {entry.entries.map((line, lineIndex) =>
                                    <span
                                        key={lineIndex}
                                        className={`log-line ${line.stream}`}
                                        data-stage={line.stage || undefined}
                                    >{line.text}</span>
                                )}
                            </div>}
                        </div>
                        : <span
                            key={i}
                            className={`log-line ${entry.stream}`}
                            data-stage={entry.stage || undefined}
                        >{entry.text}</span>
                    )}
                </COL>
            </COL>
            <ROW className={'footnote'}>
                <span onClick={() => vscode.postMessage({ type: 'help' })}>How to use</span>
                <span className='board-info'>Sipeed - Tang Nano 9K | Device: GW1NR-LV9QN88PC6/I5</span>
                <span onClick={() => vscode.postMessage({ type: 'github' })}>View on GitHub</span>
            </ROW>
        </COL>
    )
}

function fileName(path) {
    return path.split(/[\\/]/).pop();
}

ReactDOM.createRoot(document.getElementById('root')).render(
    <CacheProvider value={emotionCache}>
        <StrictMode>
            <Main/>
        </StrictMode>
    </CacheProvider>
);