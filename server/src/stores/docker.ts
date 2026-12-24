import { config } from '../config.js';

/**
 * Minimal Docker Engine API client over the unix socket (Bun's fetch `unix` option).
 * Only what creating and removing a WooCommerce shop needs.
 */

async function docker(path: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
  const { json, ...rest } = init;
  const res = await fetch(`http://docker${path}`, {
    ...rest,
    ...(json !== undefined ? { body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } } : {}),
    unix: config.DOCKER_SOCKET,
  } as RequestInit);
  return res;
}

async function ok(res: Response, what: string, allow: number[] = []): Promise<Response> {
  if (res.ok || allow.includes(res.status)) return res;
  const text = await res.text().catch(() => '');
  let message = text;
  try {
    message = JSON.parse(text).message ?? text;
  } catch {
    /* plain text */
  }
  throw new Error(`Docker ${what} failed (${res.status}): ${message.slice(0, 300)}`);
}

export async function dockerAvailable(): Promise<boolean> {
  try {
    const res = await docker('/_ping', { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function ensureImage(image: string): Promise<void> {
  const inspect = await docker(`/images/${encodeURIComponent(image)}/json`);
  if (inspect.ok) return;
  const [name, tag = 'latest'] = image.split(':');
  const res = await ok(
    await docker(`/images/create?fromImage=${encodeURIComponent(name)}&tag=${encodeURIComponent(tag)}`, { method: 'POST' }),
    `pull ${image}`,
  );
  // The pull streams JSON progress lines; it is done when the body ends.
  const body = await res.text();
  const lastError = body
    .split('\n')
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .find((l) => l?.error);
  if (lastError) throw new Error(`Docker pull ${image}: ${lastError.error}`);
}

export async function createNetwork(name: string): Promise<void> {
  await ok(await docker('/networks/create', { method: 'POST', json: { Name: name, CheckDuplicate: true } }), 'create network', [409]);
}

export interface ContainerSpec {
  name: string;
  image: string;
  env?: Record<string, string>;
  cmd?: string[];
  user?: string;
  network: string;
  aliases?: string[];
  /** volume name -> mount path */
  volumes?: Record<string, string>;
  /** container port -> host port */
  ports?: Record<number, number>;
  labels?: Record<string, string>;
  restart?: boolean;
}

export async function runContainer(spec: ContainerSpec): Promise<string> {
  const portBindings: Record<string, { HostPort: string }[]> = {};
  const exposed: Record<string, object> = {};
  for (const [inner, host] of Object.entries(spec.ports ?? {})) {
    portBindings[`${inner}/tcp`] = [{ HostPort: String(host) }];
    exposed[`${inner}/tcp`] = {};
  }
  const res = await ok(
    await docker(`/containers/create?name=${encodeURIComponent(spec.name)}`, {
      method: 'POST',
      json: {
        Image: spec.image,
        Env: Object.entries(spec.env ?? {}).map(([k, v]) => `${k}=${v}`),
        Cmd: spec.cmd,
        User: spec.user,
        Labels: { 'shop-agent': 'true', ...spec.labels },
        ExposedPorts: exposed,
        HostConfig: {
          PortBindings: portBindings,
          Mounts: Object.entries(spec.volumes ?? {}).map(([source, target]) => ({ Type: 'volume', Source: source, Target: target })),
          RestartPolicy: spec.restart ? { Name: 'unless-stopped' } : undefined,
        },
        NetworkingConfig: {
          EndpointsConfig: { [spec.network]: { Aliases: spec.aliases ?? [] } },
        },
      },
    }),
    `create ${spec.name}`,
  );
  const { Id } = (await res.json()) as { Id: string };
  await ok(await docker(`/containers/${Id}/start`, { method: 'POST' }), `start ${spec.name}`, [304]);
  return Id;
}

/** Wait for a container to exit; returns its exit code and combined output. */
export async function waitForExit(id: string): Promise<{ code: number; output: string }> {
  const res = await ok(await docker(`/containers/${id}/wait`, { method: 'POST' }), 'wait');
  const { StatusCode } = (await res.json()) as { StatusCode: number };
  const logs = await ok(await docker(`/containers/${id}/logs?stdout=1&stderr=1`), 'logs');
  return { code: StatusCode, output: demuxLogs(new Uint8Array(await logs.arrayBuffer())) };
}

/** Docker multiplexes stdout/stderr as frames: [stream, 0, 0, 0, size(4 bytes BE)] + payload. */
function demuxLogs(buf: Uint8Array): string {
  const dec = new TextDecoder();
  let out = '';
  let i = 0;
  while (i + 8 <= buf.length) {
    const size = (buf[i + 4] << 24) | (buf[i + 5] << 16) | (buf[i + 6] << 8) | buf[i + 7];
    out += dec.decode(buf.subarray(i + 8, i + 8 + size));
    i += 8 + size;
  }
  return out || dec.decode(buf);
}

export async function removeContainer(nameOrId: string): Promise<void> {
  await ok(await docker(`/containers/${encodeURIComponent(nameOrId)}?force=true&v=false`, { method: 'DELETE' }), 'remove container', [404]);
}

export async function removeVolume(name: string): Promise<void> {
  await ok(await docker(`/volumes/${encodeURIComponent(name)}?force=true`, { method: 'DELETE' }), 'remove volume', [404]);
}

export async function removeNetwork(name: string): Promise<void> {
  await ok(await docker(`/networks/${encodeURIComponent(name)}`, { method: 'DELETE' }), 'remove network', [404]);
}
