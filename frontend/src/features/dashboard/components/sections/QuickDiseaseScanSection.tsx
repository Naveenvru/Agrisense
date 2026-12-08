import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '@/components/ui/card';
import { Upload, ShieldAlert, ArrowRight, Camera } from 'lucide-react';
import { ROUTES } from '@/config/routes';

export function QuickDiseaseScanSection() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFile = (file: File) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type) || file.size > 10 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => {
      navigate(ROUTES.DISEASE, { state: { preloadedImage: reader.result } });
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.[0]) {
      handleFile(e.dataTransfer.files[0]);
    }
  };

  return (
    <Card className="glass hover-card overflow-hidden border-border/80 group relative">
      <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
        {/* Left Side: Visual Photographic Backdrop */}
        <div className="relative md:col-span-5 min-h-[220px] md:min-h-full overflow-hidden bg-surface">
          <img
            src="/images/dashboard/disease-inspect.jpg"
            alt="Leaf inspection for crop disease"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 ease-out"
            loading="lazy"
          />
          <div className="absolute inset-0 bg-gradient-to-t md:bg-gradient-to-r from-black/85 via-black/50 to-transparent" />
          
          <div className="absolute inset-0 p-6 flex flex-col justify-between">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/60 backdrop-blur-md text-xs font-semibold text-emerald-300 border border-white/15 w-fit">
              <ShieldAlert className="w-3.5 h-3.5 text-emerald-400" />
              Computer Vision Diagnostic
            </span>

            <div className="space-y-1">
              <span className="text-xl font-heading font-bold text-white drop-shadow">PlantVillage 38-Class Model</span>
              <span className="text-xs text-gray-300 block">Computer-vision leaf screening aid; confirm treatment with local extension guidance</span>
            </div>
          </div>
        </div>

        {/* Right Side: Interactive Drag & Drop Upload */}
        <div className="md:col-span-7 p-6 flex flex-col justify-between space-y-4">
          <div>
            <h3 className="text-xl font-heading font-bold text-text-primary mb-1.5">
              Instant Foliar Disease Detection
            </h3>
            <p className="text-xs text-text-secondary leading-relaxed">
              Upload or snap a high-resolution photo of any symptomatic crop leaf to identify blight, powdery mildew, rust, or pest lesions within seconds.
            </p>
          </div>

          {/* Interactive Drop Zone */}
          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-all duration-200 flex flex-col items-center justify-center gap-2 ${
              isDragging ? 'border-primary bg-primary/10' : 'border-border/80 bg-surface/40 hover:border-primary/50 hover:bg-surface/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
            />
            <div className="w-10 h-10 rounded-full bg-emerald-500/10 flex items-center justify-center text-emerald-400">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-text-primary">
                Click to browse or drag & drop leaf photo
              </p>
              <p className="text-[11px] text-text-secondary mt-0.5">
                Supports JPG, PNG, WEBP from camera or gallery
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-text-secondary">
              Supports 38 trained leaf symptom classes
            </span>
            <button
              type="button"
              onClick={() => navigate(ROUTES.DISEASE)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline"
            >
              <Camera className="w-3.5 h-3.5" />
              Open Camera Scanner
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </Card>
  );
}
