import { requireNativeModule } from 'expo';

/** start: opent een poort op 127.0.0.1 en stuurt /callback?... door naar `target`. */
export default requireNativeModule<{ start(target: string): Promise<number>; stop(): Promise<void> }>('Loopback');
