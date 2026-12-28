import { requireNativeModule } from 'expo';

/** Opent een poort op 127.0.0.1; `received` geeft de query van /callback?... zodra Safari die heeft geopend. */
export default requireNativeModule<{
  start(target: string): Promise<number>;
  received(): Promise<string | null>;
  stop(): Promise<void>;
}>('Loopback');
