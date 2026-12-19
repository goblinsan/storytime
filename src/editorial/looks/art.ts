import { createContext } from 'react';
import type { MediaAsset } from '../api';

export const PreviewArt = createContext<MediaAsset[]>([]);
