import { Injectable } from '@nestjs/common';

export interface JobHandler {
  handle(payload: Record<string, unknown>): Promise<void>;
}

@Injectable()
export class JobHandlersRegistry {
  private readonly handlers = new Map<string, JobHandler>();

  register(type: string, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  get(type: string): JobHandler | undefined {
    return this.handlers.get(type);
  }
}
