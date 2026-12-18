export type WorkflowType = 't2va' | 'fl2va' | 'ref2va';

export interface GpuFeatures {
  cooperativeMatrix: boolean;
  cooperativeMatrix2: boolean;
  bfloat16: boolean;
  fp16Storage: boolean;
  fp16Arithmetic: boolean;
}

export interface GpuNcnnInfo {
  index: number;
  name: string;
  rScore?: number;
  rebar?: boolean;
  bf16Packed?: boolean;
  bf16Storage?: boolean;
  fp16CoopMat?: string;
  bf16CoopMat?: string;
  subgroupSize?: number;
}

export interface GpuDevice {
  index: number;
  name: string;
  vendorId: 'nvidia' | 'amd' | 'intel' | 'arm' | 'qualcomm' | 'cpu' | 'other';
  vendorLabel: string;
  vendorHex: string;
  deviceID: string;
  deviceUUID: string;
  type: 'discrete' | 'integrated' | 'virtual' | 'cpu' | 'other';
  typeLabel: string;
  apiVersion: string;
  driverName: string;
  driverInfo: string;
  driverVersion: string;
  vramTotalBytes: number;
  vramBudgetBytes: number;
  vramUsageBytes: number;
  sharedTotalBytes: number;
  features: GpuFeatures;
  ncnn: GpuNcnnInfo | null;
}

export interface GpuSelection {
  mode: 'auto' | 'pinned' | 'override' | 'auto-fallback';
  gpuIndex: number;
  gpu: GpuDevice | null;
  reason: string;
}

export interface DiskUsage {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
}

export interface HardwareState {
  vulkan: {
    probedAt: string;
    gpus: GpuDevice[];
    autoIndex: number;
    vulkanOk: boolean;
    diagnostics: {
      vulkanInfoOk: boolean;
      vulkanInfoStderr: string;
      ncnnProbeLines: string[];
      driverFiles: string;
      hostLibsPresent: boolean;
    };
  };
  activeSelection: GpuSelection;
  system: {
    hostname: string;
    cpuModel: string;
    cpuCores: number;
    ramTotalBytes: number;
    ramAvailableBytes: number;
    ramUsedBytes: number;
    disks: {
      models: DiskUsage;
      outputs: DiskUsage;
      weightTmp: DiskUsage;
    };
  };
  runtime: {
    port: number;
    httpsEnabled: boolean;
    gatewayAccess?: 'admin' | 'all';
    gatewayEnabled?: boolean;
    modelsLocationMode: string;
    authorizedPaths: string[];
    appVersion: string;
  };
}

export interface StudioConfig {
  gpu: {
    mode: 'auto' | 'pinned';
    pinnedIndex: number;
    pinnedName: string;
    pinnedUuid: string;
  };
  defaults: {
    ramBudgetMiB: number;
    vramBudgetMiB: number;
    kvCacheMiB: number;
    roughMode: number;
    outputFormat: 'webm' | 'mkv';
    modelSubdir: string;
  };
  storage: {
    weightTmpDir: string;
  };
  download: {
    source: 'hf-mirror' | 'modelscope' | 'huggingface' | 'custom';
    hfEndpoint: string;
    concurrency: number;
  };
}

export interface UploadedMedia {
  originalName: string;
  savedName: string;
  path: string;
  size: number;
  url: string;
  kind?: 'image' | 'video' | 'audio';
}

export interface LoraItem {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  presetHint: string;
}

export interface RecommendedLora {
  id: string;
  name: string;
  tag: string;
  recommended: boolean;
  workflows: string[];
  approxSize: string;
  description: string;
  installed: boolean;
  loraPath: string;
  loraRel: string;
}

export interface ModelBundle {
  id: string;
  name: string;
  subtitle: string;
  approxSize: string;
  requiredFor: WorkflowType[];
  ready: boolean;
  presentCount: number;
  totalCheckCount: number;
}

export interface DownloadState {
  id: string;
  bundleId: string;
  bundleName: string;
  source: string;
  status: 'listing' | 'running' | 'completed' | 'failed' | 'cancelled';
  totalBytes: number;
  downloadedBytes: number;
  speedBps: number;
  currentFile: string;
  completedFiles: number;
  totalFiles: number;
  startedAt: string;
  error: string | null;
}

export interface ModelsState {
  modelsRoot: string;
  activeModelDir: string;
  activeModelSubdir: string;
  availableModelDirs: {
    name: string;
    path: string;
    t2vaReady: boolean;
    fl2vaReady: boolean;
    ref2vaReady: boolean;
  }[];
  workflows: {
    t2va: boolean;
    fl2va: boolean;
    ref2va: boolean;
  };
  bundles: ModelBundle[];
  loras: LoraItem[];
  recommendedLoras?: RecommendedLora[];
  download: DownloadState | null;
  weightTmpDir: string;
  weightTmpBytes: number;
}

export interface JobProgress {
  stage: string;
  percent: number;
  step: number;
  totalSteps: number;
  segment: number;
  totalSegments: number;
  secPerIt: number | null;
  etaSeconds: number | null;
  vaeChunk: number;
  vaeTotal: number;
}

export interface GenerationParams {
  workflow: WorkflowType;
  prompt: string;
  width: number;
  height: number;
  frames: number;
  steps: number | null;
  seed: number;
  roughMode: number;
  kvCacheMiB: number;
  ramBudgetMiB: number;
  vramBudgetMiB: number;
  outputFormat: 'webm' | 'mkv';
  gpu: string | number; // 'auto' (follow global) | number
  keyframes?: UploadedMedia[];
  segments?: { frames: number; prompt: string }[];
  referenceAudio?: string;
  referenceAudioName?: string;
  references?: (UploadedMedia & { kind: 'image' | 'video' | 'audio' })[];
  referenceShortEdge?: number;
  referenceVideoShortEdge?: number;
  loras?: { path: string; name: string; scale: number }[];
}

export interface JobItem {
  id: string;
  status: 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled';
  workflow: WorkflowType;
  prompt: string;
  params: GenerationParams;
  gpu: GpuSelection;
  outputFilename: string;
  outputUrl: string | null;
  outputSizeBytes: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  progress: JobProgress;
  logs: string[];
  command?: string;
  error: string | null;
}

export interface MemoryEstimate {
  ok: boolean;
  gpu: GpuSelection;
  command: string;
  error: string | null;
  availableRamMiB: number | null;
  availableVramMiB: number | null;
  budgetRamMiB: number | null;
  budgetVramMiB: number | null;
  minRamMiB: number | null;
  minVramMiB: number | null;
  exceeds: boolean;
  failureMsg: string;
  stages: {
    name: string;
    ramMiB: number;
    vramMiB: number;
    workspaceMiB: number;
    weightsMiB: number;
    placement: string;
    diskMiB: number;
  }[];
  raw: string;
}

export interface GalleryItem {
  filename: string;
  url: string;
  format: string;
  sizeBytes: number;
  mtime: string;
  meta: {
    id?: string;
    workflow?: WorkflowType;
    prompt?: string;
    params?: GenerationParams;
    gpu?: GpuSelection;
    createdAt?: string;
    finishedAt?: string;
  } | null;
}
