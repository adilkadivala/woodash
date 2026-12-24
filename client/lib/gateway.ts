/** Agent server base URL (server-side only; used by the Next.js API proxy). */
export function getGatewayUrl(): string {
  return process.env.SERVER_GATEWAY_URL || "http://127.0.0.1:4000"
}
