export function allowedOrigins(
  publicOrigin: string,
  privateDeployment: boolean,
): string[] {
  const url = new URL(publicOrigin);
  const origins = [url.origin];
  // Browsers treat localhost and 127.0.0.1 as different origins; a local
  // server is often opened through either one.
  if (
    !privateDeployment &&
    url.protocol === "http:" &&
    url.hostname === "localhost"
  ) {
    const alias = new URL(url.origin);
    alias.hostname = "127.0.0.1";
    origins.push(alias.origin);
  }
  return origins;
}
