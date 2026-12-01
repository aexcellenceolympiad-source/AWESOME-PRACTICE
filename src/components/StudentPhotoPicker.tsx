import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, Trash2, Upload, User, X } from 'lucide-react';
import { captureVideoFrameToJpeg, compressPhotoFile } from '../utils/photo';

interface StudentPhotoPickerProps {
  value: string;
  studentName?: string;
  onChange: (dataUrl: string) => void;
  compact?: boolean;
}

export default function StudentPhotoPicker({
  value,
  studentName = 'Student',
  onChange,
  compact = false,
}: StudentPhotoPickerProps) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [processing, setProcessing] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  const handleOpenCamera = async () => {
    setCameraError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Live camera is not supported on this browser. Please upload a photo from gallery.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraError('Camera access denied or unavailable. Please allow camera permission or upload a photo.');
    }
  };

  const handleSnapSelfie = () => {
    if (!videoRef.current) return;
    try {
      const jpeg = captureVideoFrameToJpeg(videoRef.current, 320, true);
      onChange(jpeg);
      stopCamera();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Unable to capture selfie.');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCameraError('');
    setProcessing(true);
    try {
      const compressed = await compressPhotoFile(file, 320);
      onChange(compressed);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setProcessing(false);
    }
  };

  const initials = (studentName || 'S')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="gloss-subpanel rounded-2xl p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center gap-3.5">
        {/* Glossy Avatar Ring */}
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border-2 border-blue-400/60 bg-gradient-to-br from-blue-600/30 via-emerald-500/20 to-yellow-400/25 shadow-md">
          {value ? (
            <img src={value} alt={studentName} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-white">
              {initials ? (
                <span className="font-display text-lg font-extrabold text-blue-300">{initials}</span>
              ) : (
                <User className="h-7 w-7 text-blue-300" />
              )}
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold text-slate-900 dark:text-white">
            {compact ? 'Student Photo / Selfie (Optional)' : 'Candidate Selfie / Profile Photo'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
            Take a quick live selfie or upload a passport photo for your admit profile &amp; leaderboard.
          </p>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={processing}
              onClick={() => void handleOpenCamera()}
              className="gloss-btn-blue inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold disabled:opacity-60"
            >
              <Camera className="h-3.5 w-3.5" />
              {value ? 'Retake Selfie' : 'Take Selfie'}
            </button>

            <button
              type="button"
              disabled={processing}
              onClick={() => fileInputRef.current?.click()}
              className="gloss-subpanel inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-700 hover:brightness-110 disabled:opacity-60 dark:text-white"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-400" />
              {processing ? 'Processing...' : 'Upload Photo'}
            </button>

            {value && (
              <button
                type="button"
                onClick={() => onChange('')}
                className="inline-flex items-center gap-1 rounded-xl border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-xs font-bold text-red-600 hover:bg-red-500/20 dark:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/*"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      {cameraError && (
        <p className="mt-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
          {cameraError}
        </p>
      )}

      {cameraOpen && (
        <div className="mt-3 overflow-hidden rounded-2xl border border-blue-500/40 bg-[#05070d] p-3">
          <div className="relative mx-auto aspect-square w-full max-w-[260px] overflow-hidden rounded-2xl border-2 border-yellow-400/50 bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full -scale-x-100 object-cover"
            />
          </div>
          <div className="mt-3 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleSnapSelfie}
              className="gloss-btn-emerald inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold"
            >
              <Check className="h-4 w-4" />
              Capture Selfie
            </button>
            <button
              type="button"
              onClick={stopCamera}
              className="gloss-subpanel inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-200"
            >
              <X className="h-4 w-4" />
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
