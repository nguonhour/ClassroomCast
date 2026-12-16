import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class LiveKitHealthService {
  constructor(private readonly config: ConfigService) {}
  async check(): Promise<void> {
    const url = new URL(this.config.getOrThrow<string>('LIVEKIT_URL'));
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    const response = await fetch(url, {
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      throw new Error(`LiveKit returned HTTP ${response.status}`);
    }
  }
}
