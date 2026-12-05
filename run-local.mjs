// Use the upstream fallback mode without invoking a model account.
if (process.argv.includes('--offline')) process.env.OPENAI_API_KEY = '';
await import('./server.js');
