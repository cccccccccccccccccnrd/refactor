// Example plugin (server side). Runs inside the Node server; hot reloaded on save.
export default function (api) {
  let ops = 0;

  // called after every change anyone makes
  api.on('op', (zineId, op) => {
    ops++;
  });

  // HTTP route: GET /api/p/<plugin-folder-name>/stats
  api.route('GET', '/stats', (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ops, zines: api.zines.list().length }));
  });

  // change print jobs, e.g. force 2 copies of everything, or swap job.pdf in 'afterPdf'
  api.on('beforePrint', (job) => {
    api.log(`print job by ${job.by}: ${job.pages?.length ?? 'all'} pages`);
    return job;
  });

  // return a function to clean up timers etc. when the plugin is reloaded
  return () => {};
}
