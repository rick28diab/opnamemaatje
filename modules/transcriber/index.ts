import { requireNativeModule } from 'expo';

/** Schrijft een audiobestand uit met Apple's spraakherkenning op het toestel zelf (iOS 26 of nieuwer). */
export default requireNativeModule<{ transcribe(uri: string, locale: string): Promise<string> }>('Transcriber');
