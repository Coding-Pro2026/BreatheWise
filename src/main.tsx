import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('BreatheWise: #root element is missing from index.html.');
}
createRoot(container).render(<App />);
