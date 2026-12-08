import { useState, useRef, useEffect } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { ROUTES } from '@/config/routes';
import { PageHeader } from '@/components/common/PageHeader';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { 
  Bug, 
  Upload, 
  Camera, 
  Sparkles, 
  RefreshCw, 
  CheckCircle2, 
  X, 
  Leaf, 
  ShieldAlert,
  History
} from 'lucide-react';
import { diseaseService } from '../services/disease.service';
import type { DiseaseInference } from '../services/disease.service';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { PageTransition } from '@/components/common/PageTransition';

interface ScanHistoryItem {
  id: string;
  timestamp: string;
  cropName: string;
  imagePreview: string;
  diagnosis: string;
  notes: string;
  inference: DiseaseInference;
}

const SUPPORTED_CROPS = [
  'Apple', 'Blueberry', 'Cherry', 'Corn (Maize)', 'Grape', 'Orange', 'Peach',
  'Pepper (Bell)', 'Potato', 'Raspberry', 'Soybean', 'Squash', 'Strawberry', 'Tomato',
];

// Client-side image compression helper to ensure fast payload transmission
const compressImage = (dataUrl: string, maxWidth = 1024, maxHeight = 1024): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      let width = img.width;
      let height = img.height;

      if (width > maxWidth || height > maxHeight) {
        if (width > height) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        } else {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } else {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
};

export function DiseasePage() {
  const { user } = useAuth();
  const location = useLocation();
  const aiEnabled = Boolean(user?.preferences?.aiAssistanceEnabled);
  const [inputMode, setInputMode] = useState<'upload' | 'camera'>('upload');
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [cropName, setCropName] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ inference: DiseaseInference; notes: string } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanHistory, setScanHistory] = useState<ScanHistoryItem[]>([]);

  useEffect(() => {
    if (location.state?.preloadedImage && !selectedImage) {
      void compressImage(String(location.state.preloadedImage)).then((compressed) => {
        setSelectedImage(compressed);
      });
    }
  }, [location.state, selectedImage]);

  // Camera state
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (isCameraActive && videoRef.current && mediaStreamRef.current) {
      videoRef.current.srcObject = mediaStreamRef.current;
    }
  }, [isCameraActive]);

  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  // File Upload Handler
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type) || file.size > 10 * 1024 * 1024) {
      toast.error('Please select a supported JPEG, PNG, or WebP image under 10 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const rawDataUrl = reader.result as string;
      const compressed = await compressImage(rawDataUrl);
      setSelectedImage(compressed);
      setResult(null);
      setScanError(null);
    };
    reader.readAsDataURL(file);
  };

  // Start Camera
  const startCamera = async () => {
    try {
      setInputMode('camera');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      mediaStreamRef.current = stream;
      setIsCameraActive(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to access camera. Please check camera permissions.';
      toast.error(msg);
      console.error('Camera access error:', err);
    }
  };

  // Stop Camera
  const stopCamera = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setIsCameraActive(false);
  };

  // Capture Camera Snapshot
  const capturePhoto = async () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg');
      const compressed = await compressImage(dataUrl);
      setSelectedImage(compressed);
      stopCamera();
      setInputMode('upload');
      setResult(null);
      toast.success('Photo captured successfully!');
    }
  };

  // Clear Selected Image
  const clearSelection = () => {
    setSelectedImage(null);
    setResult(null);
    setScanError(null);
    stopCamera();
  };

  // Submit the selected image to the FastAPI disease classifier through the authenticated backend.
  const handleScan = async () => {
    if (!aiEnabled) {
      toast.error('Enable AI assistance in Settings before submitting crop photos for analysis.');
      return;
    }
    if (!selectedImage) {
      toast.error('Please upload or capture a crop photo first.');
      return;
    }

    setIsScanning(true);
    setUploadProgress(0);
    setResult(null);
    setScanError(null);

    try {
      const inference = await diseaseService.analyzeImage({
        imageBase64: selectedImage,
        cropName: cropName.trim() || undefined,
      }, setUploadProgress);

      const farmerNotes = notes.trim();
      setResult({ inference, notes: farmerNotes });
      toast.success('Disease image classification completed. Review the confidence and advisory.');

      // Save to history
      const historyItem: ScanHistoryItem = {
        id: Date.now().toString(),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        cropName: cropName.trim() || 'General Crop',
        imagePreview: selectedImage,
        diagnosis: `${inference.predicted_crop}: ${inference.predicted_condition}`,
        notes: farmerNotes,
        inference,
      };

      setScanHistory((prev) => [historyItem, ...prev.slice(0, 5)]);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string | string[] } }; message?: string };
      const rawMsg = e?.response?.data?.message;
      const msg = Array.isArray(rawMsg)
        ? rawMsg.join('; ')
        : rawMsg || e?.message || 'Failed to scan image. Please try again.';
      setScanError(msg);
      toast.error(msg);
      console.error('Disease scan error:', err);
    } finally {
      setIsScanning(false);
      setUploadProgress(null);
    }
  };

  const cropIsSupported = !cropName.trim() || SUPPORTED_CROPS.some(
    (crop) => crop.toLowerCase() === cropName.trim().toLowerCase(),
  );
  const inference = result?.inference;

  return (
    <PageTransition className="space-y-6 max-w-7xl mx-auto pb-12">
      <PageHeader 
        title="AI Disease Image Classification"
        description="The EfficientNet-B4 model screens for supported PlantVillage crop conditions. Uploaded images are sent to the AgriSense AI service only after you enable AI assistance; results are not a confirmed field diagnosis."
      />
      <div role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-text-primary">
        This model always selects from its 38 PlantVillage classes. It cannot reject non-leaf or unfamiliar images, so those inputs can receive misleading labels. Supported crops: {SUPPORTED_CROPS.join(', ')}.
      </div>
      {!aiEnabled && <div className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm text-text-primary">AI assistance is off. Enable it in <Link className="font-semibold text-primary underline" to={ROUTES.SETTINGS}>Settings → AI Preferences</Link> before starting a scan.</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Image Input & Scanning Controls */}
        <div className="lg:col-span-5 space-y-6">
          <Card className="glass border-primary/20 shadow-md">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg font-heading flex items-center gap-2">
                  <Camera className="w-5 h-5 text-primary" /> Crop Photo Input
                </CardTitle>
                <div className="flex bg-surface-hover rounded-lg p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => { stopCamera(); setInputMode('upload'); }}
                    className={`px-3 py-1 rounded-md transition-colors ${inputMode === 'upload' ? 'bg-primary text-white font-medium' : 'text-text-secondary'}`}
                  >
                    Upload File
                  </button>
                  <button
                    type="button"
                    onClick={startCamera}
                    className={`px-3 py-1 rounded-md transition-colors ${inputMode === 'camera' ? 'bg-primary text-white font-medium' : 'text-text-secondary'}`}
                  >
                    Live Camera
                  </button>
                </div>
              </div>
              <CardDescription>Capture leaf, stem, or fruit symptoms clearly.</CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {/* Camera Feed Mode */}
              {inputMode === 'camera' && isCameraActive && (
                <div className="relative rounded-xl overflow-hidden bg-black aspect-video flex flex-col items-center justify-center border-2 border-primary/50">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute bottom-4 flex items-center gap-3">
                    <Button type="button" onClick={capturePhoto} className="gap-2 bg-primary hover:bg-primary-hover shadow-lg">
                      <Camera className="w-4 h-4" /> Snap Photo
                    </Button>
                    <Button type="button" onClick={stopCamera} variant="outline" size="icon" className="bg-background/80">
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              )}

              {/* Upload Mode or Captured Image Preview */}
              {inputMode === 'upload' && !selectedImage && (
                <label 
                  htmlFor="crop-photo-file"
                  className="border-2 border-dashed border-primary/30 hover:border-primary rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all bg-surface/50 hover:bg-surface-hover/80 group"
                >
                  <input
                    id="crop-photo-file"
                    name="cropPhotoFile"
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <div className="p-4 bg-primary/10 group-hover:bg-primary/20 rounded-full mb-3 text-primary transition-colors">
                    <Upload className="w-8 h-8" />
                  </div>
                  <h4 className="font-heading font-medium text-text-primary mb-1">
                    Drag & Drop or Click to Select Image
                  </h4>
                  <p className="text-xs text-text-secondary max-w-xs">
                    Supports JPEG, PNG, WebP crop photos up to 10MB
                  </p>
                </label>
              )}

              {/* Selected Image Preview with Laser Scanning Overlay */}
              {selectedImage && (
                <div className="relative rounded-xl overflow-hidden border border-border bg-black group">
                  <img
                    src={selectedImage}
                    alt="Crop symptom preview"
                    className="w-full h-64 object-contain bg-surface"
                  />
                  
                  {/* Laser Scanning Animation */}
                  {isScanning && (
                    <div className="absolute inset-0 bg-primary/10 flex flex-col items-center justify-center pointer-events-none">
                      <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-primary to-transparent shadow-[0_0_15px_#22c55e] animate-bounce" />
                      <div className="bg-background/90 text-primary text-xs font-mono px-3 py-1.5 rounded-full flex items-center gap-2 border border-primary/30 shadow-lg">
                        <Sparkles className="w-3.5 h-3.5 animate-spin" /> AgriSense vision model scanning...
                      </div>
                    </div>
                  )}

                  {!isScanning && (
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="absolute top-3 right-3 p-1.5 bg-background/80 hover:bg-background text-text-primary rounded-full shadow transition-colors"
                      title="Remove image"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {/* Crop Name & Symptoms Input */}
              <div className="space-y-3">
                <div>
                  <label htmlFor="crop-name" className="text-xs font-medium text-text-secondary mb-1.5 block">
                    Crop Variety / Name (Optional)
                  </label>
                  <Input
                    id="crop-name"
                    name="cropName"
                    placeholder="e.g. Tomato, Potato, Corn (Maize)"
                    value={cropName}
                    onChange={(e) => setCropName(e.target.value)}
                  />
                  {/* Quick crop chips */}
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {SUPPORTED_CROPS.map((crop) => (
                      <button
                        key={crop}
                        type="button"
                        onClick={() => setCropName(crop)}
                        className={`text-xs px-2.5 py-1 rounded-md transition-colors ${cropName === crop ? 'bg-primary/20 text-primary border border-primary/30 font-medium' : 'bg-surface hover:bg-surface-hover text-text-secondary'}`}
                      >
                        {crop}
                      </button>
                    ))}
                  </div>
                  {!cropIsSupported && (
                    <p role="status" className="mt-2 text-xs text-amber-300">
                      “{cropName.trim()}” is not among this model’s supported crops. The classifier may still return a label; treat that result as unreliable.
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="crop-notes" className="text-xs font-medium text-text-secondary mb-1.5 block">
                    Farmer Notes (Optional; not used by the image classifier)
                  </label>
                  <textarea
                    id="crop-notes"
                    name="cropNotes"
                    placeholder="e.g. Yellow leaves with dark spots, wilting stems after rain..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-input bg-surface text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>

              {/* Submit Action */}
              <Button
                type="button"
                onClick={handleScan}
                disabled={!selectedImage || isScanning || !aiEnabled}
                className="w-full gap-2 py-6 text-base font-medium shadow-md bg-gradient-to-r from-primary to-emerald-600 hover:from-primary-hover hover:to-emerald-700 text-white"
              >
                {isScanning ? (
                  <>
                    <RefreshCw className="w-5 h-5 animate-spin" /> Analyzing with AgriSense vision model...
                  </>
                ) : (
                  <>
                    <Bug className="w-5 h-5" /> Run Disease Detection Scan
                  </>
                )}
              </Button>
              {isScanning && uploadProgress !== null && (
                <div role="status" aria-live="polite" className="space-y-1">
                  <div className="flex justify-between text-xs text-text-secondary">
                    <span>{uploadProgress < 100 ? `Uploading image · ${uploadProgress}%` : 'Image sent · waiting for model inference'}</span>
                    {uploadProgress < 100 && <span>{uploadProgress}%</span>}
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface">
                    <div className="h-full bg-primary transition-[width]" style={{ width: `${uploadProgress}%` }} />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Diagnostic Results & Pathology Report */}
        <div className="lg:col-span-7 space-y-6">
          {scanError && !isScanning && (
            <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-text-primary flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-red-400">Disease detection request could not be completed</p>
                <p className="mt-1 text-text-secondary">{scanError}</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setScanError(null)}>
                Dismiss
              </Button>
            </div>
          )}
          {!result && !isScanning && (
            <Card className="glass border-dashed p-12 flex flex-col items-center justify-center text-center h-full min-h-[400px]">
              <div className="p-4 bg-primary/10 rounded-full mb-4 text-primary">
                <Leaf className="w-10 h-10" />
              </div>
              <h3 className="text-xl font-heading font-semibold text-text-primary mb-2">
                Ready for Crop Pathology Scan
              </h3>
              <p className="text-text-secondary max-w-md text-sm mb-6">
                Upload or snap a clear leaf photo. The model returns its top supported classes and confidence; it does not assess severity or prescribe treatment.
              </p>
              <div className="grid grid-cols-2 gap-3 text-left w-full max-w-sm text-xs text-text-secondary">
                <div className="flex items-center gap-2 p-2 bg-surface/50 rounded-lg">
                  <CheckCircle2 className="w-4 h-4 text-primary shrink-0" /> 38 supported classes
                </div>
                <div className="flex items-center gap-2 p-2 bg-surface/50 rounded-lg">
                  <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" /> Confidence and uncertainty
                </div>
                <div className="flex items-center gap-2 p-2 bg-surface/50 rounded-lg">
                  <Leaf className="w-4 h-4 text-emerald-500 shrink-0" /> Top-three class candidates
                </div>
                <div className="flex items-center gap-2 p-2 bg-surface/50 rounded-lg">
                  <Sparkles className="w-4 h-4 text-blue-500 shrink-0" /> Expert review when uncertain
                </div>
              </div>
            </Card>
          )}

          {isScanning && (
            <Card className="glass p-12 flex flex-col items-center justify-center text-center h-full min-h-[400px] space-y-4">
              <div className="relative">
                <div className="w-16 h-16 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
                <Sparkles className="w-6 h-6 text-primary absolute inset-0 m-auto" />
              </div>
              <div>
                <h3 className="text-lg font-heading font-medium text-text-primary">
                  Running AgriSense Disease Detection...
                </h3>
                <p className="text-xs text-text-secondary mt-1">
                  Inspecting image texture, leaf spots, and plant symptoms against agricultural database
                </p>
              </div>
            </Card>
          )}

          {inference && !isScanning && (
            <Card className="glass border-primary/30 shadow-lg animate-in fade-in duration-300">
              <CardHeader className="border-b border-border/50 pb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="p-2 bg-primary/20 text-primary rounded-lg">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <div>
                      <CardTitle className="text-lg font-heading">
                        Image Classification Result
                      </CardTitle>
                      <CardDescription className="text-xs flex items-center gap-2 mt-0.5">
                        <span>Model <strong className="text-primary">{inference.architecture || inference.model_version.split(/[\\/]/).pop() || 'EfficientNetB4'}</strong></span>
                        <span>•</span>
                        <span>Scanned at {new Date().toLocaleTimeString()} (local browser time)</span>
                      </CardDescription>
                    </div>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={() => setResult(null)} className="gap-1.5 text-xs">
                    <RefreshCw className="w-3.5 h-3.5" /> New Scan
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg bg-surface/60 p-3">
                    <p className="text-xs text-text-secondary">Predicted crop</p>
                    <p className="mt-1 font-semibold text-text-primary">{inference.predicted_crop}</p>
                  </div>
                  <div className="rounded-lg bg-surface/60 p-3">
                    <p className="text-xs text-text-secondary">Predicted condition</p>
                    <p className="mt-1 font-semibold text-text-primary">{inference.predicted_condition}</p>
                  </div>
                  <div className="rounded-lg bg-surface/60 p-3">
                    <p className="text-xs text-text-secondary">Model confidence</p>
                    <p className="mt-1 font-semibold text-text-primary">{Math.round(inference.confidence_score * 100)}% · {inference.confidence_tier.replace(/_/g, ' ')}</p>
                  </div>
                  <div className="rounded-lg bg-surface/60 p-3">
                    <p className="text-xs text-text-secondary">Class status</p>
                    <p className="mt-1 font-semibold text-text-primary">{inference.is_healthy ? 'Healthy class' : 'Disease class'}</p>
                  </div>
                </div>

                <p className="rounded-lg border border-border bg-surface/40 p-3 text-xs text-text-secondary">
                  Score is the model’s softmax output, not calibrated field accuracy or the probability that this diagnosis is correct.
                </p>

                {inference.requires_expert_verification && (
                  <div role="alert" className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-text-primary">
                    <ShieldAlert className="h-5 w-5 shrink-0 text-amber-500" />
                    <p>{inference.uncertainty_advisory}</p>
                  </div>
                )}

                {inference.gradcam_warning && (
                  <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-text-primary">
                    {inference.gradcam_warning}
                  </div>
                )}

                {inference.crop_compatibility === 'mismatch' && (
                  <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-text-primary">
                    The predicted crop differs from the crop name you supplied. Verify the selected crop and image before acting.
                  </div>
                )}

                <div>
                  <h4 className="mb-2 text-sm font-semibold text-text-primary">Top predictions</h4>
                  <ol className="space-y-2">
                    {inference.top_predictions.map((prediction) => (
                      <li key={prediction.raw_class} className="flex items-center justify-between rounded-lg bg-surface/50 px-3 py-2 text-sm">
                        <span className="text-text-primary">{prediction.crop} · {prediction.condition}</span>
                        <span className="font-medium text-text-secondary">{Math.round(prediction.confidence_score * 100)}%</span>
                      </li>
                    ))}
                  </ol>
                </div>

                {inference.gradcam_heatmap_base64 && (
                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-text-primary">Grad-CAM visualization</h4>
                    <img
                      src={`data:image/png;base64,${inference.gradcam_heatmap_base64}`}
                      alt="Grad-CAM visualization highlighting image regions used by the classifier"
                      className="max-h-72 w-full rounded-lg border border-border object-contain"
                    />
                  </div>
                )}

                {result?.notes && (
                  <p className="rounded-lg bg-surface/40 p-3 text-xs text-text-secondary">
                    Farmer note (not analyzed by the classifier): {result.notes}
                  </p>
                )}
                <p className="text-xs text-text-secondary">
                  {inference.model_limitations} It does not confirm a diagnosis or provide treatment instructions.
                </p>
              </CardContent>
            </Card>
          )}

          {/* Session History list */}
          {scanHistory.length > 0 && (
            <Card className="glass">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-heading flex items-center gap-2">
                  <History className="w-4 h-4 text-primary" /> Session Diagnostic History ({scanHistory.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {scanHistory.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setResult({ inference: item.inference, notes: item.notes })}
                    className="flex items-center gap-3 p-2.5 rounded-lg bg-surface hover:bg-surface-hover border border-border/40 cursor-pointer transition-all"
                  >
                    <img src={item.imagePreview} alt="Thumbnail" className="w-10 h-10 rounded object-cover bg-black" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-text-primary truncate">{item.cropName}</span>
                        <span className="text-[10px] text-text-muted">{item.timestamp}</span>
                      </div>
                      <p className="text-[11px] text-text-secondary truncate mt-0.5">
                        {item.diagnosis.split('\n')[0].replace(/[^a-zA-Z0-9 :]/g, '') || 'Diagnosis Report'}
                      </p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </PageTransition>
  );
}
