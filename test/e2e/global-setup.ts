const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

export default async function setup(): Promise<void> {
  const url = `${BASE_URL}/health`;
  let healthy = false;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    healthy = response.ok;
  } catch {
    healthy = false;
  }
  if (!healthy) {
    throw new Error(
      `The stack is not running at ${url}. Start it with "make up background=yes" (or set BASE_URL) and run npm test again.`,
    );
  }
}
