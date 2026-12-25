import { spawn } from 'node:child_process';

const services = ['chat', 'assistant', 'mock-llm'].map((name, index) =>
  spawn(process.execPath, ['dist/' + name + '/server.js'], {
    stdio: 'inherit',
    env: { ...process.env, PORT: String(3000 + index) },
  })
);
function stop() {
  for (const service of services) service.kill();
}
for (const service of services) {
  service.once('exit', (code) => {
    if (code) process.exitCode = code;
    stop();
  });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
