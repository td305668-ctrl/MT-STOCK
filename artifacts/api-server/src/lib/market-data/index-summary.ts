import { SsiFastConnectClient, type SsiIndexSummary } from "./ssi-fastconnect";

const CACHE_MS = 60_000;
let client: SsiFastConnectClient | null = null;
let cached: { expires: number; value: SsiIndexSummary } | null = null;

/** Latest VN-Index summary from SSI. Failures throw and are not cached. */
export async function getVnIndexSummary(): Promise<SsiIndexSummary> {
  if (cached && cached.expires > Date.now()) return cached.value;
  client ??= new SsiFastConnectClient();
  const value = await client.getIndexSummary("VNINDEX");
  cached = { expires: Date.now() + CACHE_MS, value };
  return value;
}
