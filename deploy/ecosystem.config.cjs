// pm2 config for production. Secrets live in apps/api/.env (not in git).
module.exports = {
  apps: [
    {
      name: 'metra-hub',
      cwd: __dirname + '/../apps/api',
      script: '../../node_modules/tsx/dist/cli.mjs',
      args: '--env-file-if-exists=.env src/server.ts',
      interpreter: 'node',
      max_memory_restart: '512M',
      restart_delay: 5000,
      // pm2 runs as a Windows service whose default %TEMP% isn't writable; tsx needs it for its IPC socket.
      env: { NODE_ENV: 'production', TEMP: 'C:\\Windows\\Temp', TMP: 'C:\\Windows\\Temp' },
    },
  ],
};
