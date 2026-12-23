import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {applyThemeToDocument, readStoredTheme} from './utils/theme.ts';
import './index.css';

applyThemeToDocument(readStoredTheme());

createRoot(document.getElementById('root')!).render(<App />);
