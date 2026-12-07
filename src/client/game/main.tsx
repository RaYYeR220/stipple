import '../styles/fonts.css';
import '../styles/tokens.css';
import '../styles/game.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
