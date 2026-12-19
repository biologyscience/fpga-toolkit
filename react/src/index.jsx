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
                setLogs((current) => [...current, message.text]);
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

    return (
        <COL className={'main'}>
            <ROW className={'folder'}>
                <span>OSS CAD Suite Folder</span>
                <input disabled value={OSSCADSuiteFolder} readOnly/>
                <button onClick={() => vscode.postMessage({ type: 'browseOss' })}><LaunchRounded/></button>
            </ROW>
            <ROW className={'files'}>
                <COL className={`type ${verilogFile?.length > 0 ? 'green' : 'red'}`}>
                    <span className='format'>Verilog (.v)</span>
                    <span className='overflowPrevent'>{verilogFile}</span>
                </COL>
                <div className={`loader ${loader ? 'show' : null}`}/>
                <COL className={`type ${cstFile?.length > 0 ? 'green' : 'red'}`}>
                    <span className='format'>Constraint (.cst)</span>
                    <span className='overflowPrevent'>{cstFile}</span>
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
                    {logs.map((x, i) => <span key={i}>{x}</span>)}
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