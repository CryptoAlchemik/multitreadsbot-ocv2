export interface OpenCodeAvailabilityClient {
  readonly server: {
    readonly info: () => Promise<unknown>;
  };
}

export async function checkAvailability(client: OpenCodeAvailabilityClient): Promise<boolean> {
  try {
    await client.server.info();
    return true;
  } catch {
    return false;
  }
}
