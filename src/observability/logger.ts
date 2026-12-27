import type { DestinationStream, Logger } from 'pino';

/** The pino logger of a service, one line after the log contract per entry, on stdout unless told otherwise. */
export function createLogger(
  _environment: NodeJS.ProcessEnv,
  _destination?: DestinationStream,
): Logger {
  void [_environment, _destination];
  throw new Error('not implemented');
}
