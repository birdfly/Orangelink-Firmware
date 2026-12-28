import { NativeModule, requireNativeModule } from 'expo';

import { OrangeDfuModuleEvents, StartDfuOptions } from './OrangeDfu.types';

declare class OrangeDfuModule extends NativeModule<OrangeDfuModuleEvents> {
  startDfu(options: StartDfuOptions): Promise<void>;
  abort(): Promise<boolean>;
  isRunning(): Promise<boolean>;
  getPreferredLanguages(): string[];
}

export default requireNativeModule<OrangeDfuModule>('OrangeDfu');
