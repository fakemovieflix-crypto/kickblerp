export async function listenTestServer(server) {
  while (true) {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    // Windows can assign 10080, which the Fetch standard reserves for Amanda.
    if (server.address().port !== 10080) return;
    await new Promise((resolve) => server.close(resolve));
  }
}
