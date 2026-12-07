param(
  [Parameter(Mandatory = $true)][string]$OutPath,
  [ValidateSet('system', 'system_plus_mic')][string]$Mode = 'system'
)

$ErrorActionPreference = 'Stop'

$csCode = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class WasapiLoopbackRecorder
{
    private const int CLSCTX_ALL = 23;
    private const int AUDCLNT_SHAREMODE_SHARED = 0;
    private const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
    private const int WAVE_FORMAT_PCM = 1;
    private const int WAVE_FORMAT_IEEE_FLOAT = 3;
    private const int WAVE_FORMAT_EXTENSIBLE = 0xFFFE;

    private static readonly Guid CLSID_MMDeviceEnumerator = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");
    private static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    private static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
    private static readonly Guid KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = new Guid("00000003-0000-0010-8000-00aa00389b71");
    private static readonly Guid KSDATAFORMAT_SUBTYPE_PCM = new Guid("00000001-0000-0010-8000-00aa00389b71");

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioClient
    {
        int Initialize(int ShareMode, uint StreamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
        int GetBufferSize(out uint pNumBufferFrames);
        int GetStreamLatency(out long phnsLatency);
        int GetCurrentPadding(out uint pNumPaddingFrames);
        int IsFormatSupported(int ShareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        int GetMixFormat(out IntPtr ppDeviceFormat);
        int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        int Start();
        int Stop();
        int Reset();
        int SetEventHandle(IntPtr eventHandle);
        int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioCaptureClient
    {
        int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        int ReleaseBuffer(uint NumFramesRead);
        int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    private sealed class FormatInfo
    {
        public int Channels;
        public int SampleRate;
        public int BitsPerSample;
        public bool IsFloat;
    }

    private static FormatInfo ParseFormat(IntPtr fmtPtr)
    {
        var wfx = (WAVEFORMATEX)Marshal.PtrToStructure(fmtPtr, typeof(WAVEFORMATEX));
        bool isFloat = (wfx.wFormatTag == WAVE_FORMAT_IEEE_FLOAT);
        if (wfx.wFormatTag == WAVE_FORMAT_EXTENSIBLE && wfx.cbSize >= 22)
        {
            byte[] guidBytes = new byte[16];
            Marshal.Copy(IntPtr.Add(fmtPtr, 24), guidBytes, 0, 16);
            Guid sub = new Guid(guidBytes);
            if (sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT) isFloat = true;
            else if (sub == KSDATAFORMAT_SUBTYPE_PCM) isFloat = false;
        }
        return new FormatInfo
        {
            Channels = Math.Max(1, (int)wfx.nChannels),
            SampleRate = Math.Max(8000, (int)wfx.nSamplesPerSec),
            BitsPerSample = Math.Max(8, (int)wfx.wBitsPerSample),
            IsFloat = isFloat
        };
    }

    private static float[] DecodeToStereoFloat(IntPtr dataPtr, int frames, uint flags, FormatInfo fmt, int targetSampleRate)
    {
        int srcChannels = fmt.Channels;
        float[] srcStereo = new float[frames * 2];
        if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) == 0 && dataPtr != IntPtr.Zero && frames > 0)
        {
            int bytesPerSample = fmt.BitsPerSample / 8;
            int totalBytes = frames * srcChannels * bytesPerSample;
            byte[] raw = new byte[totalBytes];
            Marshal.Copy(dataPtr, raw, 0, totalBytes);

            for (int f = 0; f < frames; f++)
            {
                float left = 0f;
                float right = 0f;
                for (int c = 0; c < Math.Min(srcChannels, 2); c++)
                {
                    int off = (f * srcChannels + c) * bytesPerSample;
                    float sample = 0f;
                    if (fmt.IsFloat && bytesPerSample == 4)
                    {
                        sample = BitConverter.ToSingle(raw, off);
                    }
                    else if (!fmt.IsFloat && bytesPerSample == 2)
                    {
                        sample = BitConverter.ToInt16(raw, off) / 32768f;
                    }
                    else if (!fmt.IsFloat && bytesPerSample == 4)
                    {
                        sample = BitConverter.ToInt32(raw, off) / 2147483648f;
                    }
                    if (c == 0) left = sample;
                    else right = sample;
                }
                if (srcChannels == 1) right = left;
                srcStereo[f * 2] = left;
                srcStereo[f * 2 + 1] = right;
            }
        }

        if (fmt.SampleRate == targetSampleRate || frames == 0)
        {
            return srcStereo;
        }

        int outFrames = Math.Max(1, (int)Math.Round((double)frames * targetSampleRate / fmt.SampleRate));
        float[] resampled = new float[outFrames * 2];
        double ratio = (double)(frames - 1) / Math.Max(1, outFrames - 1);
        for (int i = 0; i < outFrames; i++)
        {
            double pos = i * ratio;
            int idx = Math.Min(frames - 1, (int)pos);
            int idxNext = Math.Min(frames - 1, idx + 1);
            float frac = (float)(pos - idx);
            resampled[i * 2] = srcStereo[idx * 2] * (1f - frac) + srcStereo[idxNext * 2] * frac;
            resampled[i * 2 + 1] = srcStereo[idx * 2 + 1] * (1f - frac) + srcStereo[idxNext * 2 + 1] * frac;
        }
        return resampled;
    }

    private static void WriteWavHeader(BinaryWriter bw, int sampleRate, short channels, short bitsPerSample, long dataBytes)
    {
        bw.Seek(0, SeekOrigin.Begin);
        bw.Write(new char[] { 'R', 'I', 'F', 'F' });
        bw.Write((uint)(36 + dataBytes));
        bw.Write(new char[] { 'W', 'A', 'V', 'E' });
        bw.Write(new char[] { 'f', 'm', 't', ' ' });
        bw.Write((uint)16);
        bw.Write((ushort)1);
        bw.Write((ushort)channels);
        bw.Write((uint)sampleRate);
        bw.Write((uint)(sampleRate * channels * (bitsPerSample / 8)));
        bw.Write((ushort)(channels * (bitsPerSample / 8)));
        bw.Write((ushort)bitsPerSample);
        bw.Write(new char[] { 'd', 'a', 't', 'a' });
        bw.Write((uint)dataBytes);
    }

    private static volatile bool _stopRequested = false;

    public static int Run(string outPath, bool includeMic)
    {
        _stopRequested = false;
        Thread stdinThread = new Thread(() =>
        {
            try
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    if (line.Trim().Equals("STOP", StringComparison.OrdinalIgnoreCase))
                    {
                        _stopRequested = true;
                        break;
                    }
                }
                _stopRequested = true;
            }
            catch
            {
                _stopRequested = true;
            }
        });
        stdinThread.IsBackground = true;
        stdinThread.Start();

        var enumeratorType = Type.GetTypeFromCLSID(CLSID_MMDeviceEnumerator);
        var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(enumeratorType);

        IMMDevice renderDev;
        Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 0, out renderDev));
        Guid iidClient = IID_IAudioClient;
        object sysClientObj;
        Marshal.ThrowExceptionForHR(renderDev.Activate(ref iidClient, CLSCTX_ALL, IntPtr.Zero, out sysClientObj));
        var sysClient = (IAudioClient)sysClientObj;

        IntPtr sysFmtPtr;
        Marshal.ThrowExceptionForHR(sysClient.GetMixFormat(out sysFmtPtr));
        var sysFmt = ParseFormat(sysFmtPtr);
        int targetRate = sysFmt.SampleRate;
        Marshal.ThrowExceptionForHR(sysClient.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, 10000000, 0, sysFmtPtr, IntPtr.Zero));
        Marshal.FreeCoTaskMem(sysFmtPtr);

        Guid iidCapture = IID_IAudioCaptureClient;
        object sysCapObj;
        Marshal.ThrowExceptionForHR(sysClient.GetService(ref iidCapture, out sysCapObj));
        var sysCapture = (IAudioCaptureClient)sysCapObj;

        IAudioClient micClient = null;
        IAudioCaptureClient micCapture = null;
        FormatInfo micFmt = null;

        if (includeMic)
        {
            try
            {
                IMMDevice micDev;
                int hrDev = enumerator.GetDefaultAudioEndpoint(1, 0, out micDev);
                if (hrDev == 0 && micDev != null)
                {
                    object micClientObj;
                    Marshal.ThrowExceptionForHR(micDev.Activate(ref iidClient, CLSCTX_ALL, IntPtr.Zero, out micClientObj));
                    micClient = (IAudioClient)micClientObj;
                    IntPtr micFmtPtr;
                    Marshal.ThrowExceptionForHR(micClient.GetMixFormat(out micFmtPtr));
                    micFmt = ParseFormat(micFmtPtr);
                    Marshal.ThrowExceptionForHR(micClient.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 10000000, 0, micFmtPtr, IntPtr.Zero));
                    Marshal.FreeCoTaskMem(micFmtPtr);
                    object micCapObj;
                    Marshal.ThrowExceptionForHR(micClient.GetService(ref iidCapture, out micCapObj));
                    micCapture = (IAudioCaptureClient)micCapObj;
                }
            }
            catch
            {
                Console.WriteLine("WARN:no_mic");
                Console.Out.Flush();
                micClient = null;
                micCapture = null;
            }
        }

        string dir = Path.GetDirectoryName(outPath);
        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);

        long totalDataBytes = 0;
        var sysQueue = new Queue<float>();
        var micQueue = new Queue<float>();

        using (var fs = new FileStream(outPath, FileMode.Create, FileAccess.Write, FileShare.Read))
        using (var bw = new BinaryWriter(fs))
        {
            WriteWavHeader(bw, targetRate, 2, 16, 0);
            Marshal.ThrowExceptionForHR(sysClient.Start());
            if (micClient != null) Marshal.ThrowExceptionForHR(micClient.Start());

            Console.WriteLine("READY");
            Console.Out.Flush();

            var sw = Stopwatch.StartNew();
            long writtenFrames = 0;
            long lastLevelMs = 0;
            double levelSumSq = 0;
            int levelCount = 0;

            while (!_stopRequested)
            {
                uint pktLen = 0;
                while (sysCapture.GetNextPacketSize(out pktLen) == 0 && pktLen > 0)
                {
                    IntPtr dataPtr;
                    uint numFrames;
                    uint flags;
                    ulong devPos;
                    ulong qpcPos;
                    if (sysCapture.GetBuffer(out dataPtr, out numFrames, out flags, out devPos, out qpcPos) == 0)
                    {
                        float[] samples = DecodeToStereoFloat(dataPtr, (int)numFrames, flags, sysFmt, targetRate);
                        for (int i = 0; i < samples.Length; i++) sysQueue.Enqueue(samples[i]);
                        sysCapture.ReleaseBuffer(numFrames);
                    }
                    else break;
                }

                if (micCapture != null)
                {
                    uint micPktLen = 0;
                    while (micCapture.GetNextPacketSize(out micPktLen) == 0 && micPktLen > 0)
                    {
                        IntPtr dataPtr;
                        uint numFrames;
                        uint flags;
                        ulong devPos;
                        ulong qpcPos;
                        if (micCapture.GetBuffer(out dataPtr, out numFrames, out flags, out devPos, out qpcPos) == 0)
                        {
                            float[] samples = DecodeToStereoFloat(dataPtr, (int)numFrames, flags, micFmt, targetRate);
                            for (int i = 0; i < samples.Length; i++) micQueue.Enqueue(samples[i]);
                            micCapture.ReleaseBuffer(numFrames);
                        }
                        else break;
                    }
                }

                long expectedFrames = (long)(sw.Elapsed.TotalSeconds * targetRate);
                long framesAvailable = Math.Max(sysQueue.Count / 2, micQueue.Count / 2);
                long framesToWrite = Math.Max(framesAvailable, expectedFrames - writtenFrames);

                if (framesToWrite > 0)
                {
                    byte[] pcmBuf = new byte[framesToWrite * 4];
                    for (long f = 0; f < framesToWrite; f++)
                    {
                        float sL = sysQueue.Count > 0 ? sysQueue.Dequeue() : 0f;
                        float sR = sysQueue.Count > 0 ? sysQueue.Dequeue() : 0f;
                        float mL = micQueue.Count > 0 ? micQueue.Dequeue() : 0f;
                        float mR = micQueue.Count > 0 ? micQueue.Dequeue() : 0f;

                        float outL = Math.Max(-1f, Math.Min(1f, sL + mL));
                        float outR = Math.Max(-1f, Math.Min(1f, sR + mR));

                        levelSumSq += (outL * outL + outR * outR) * 0.5;
                        levelCount++;

                        short iL = (short)(outL * 32767f);
                        short iR = (short)(outR * 32767f);
                        int off = (int)(f * 4);
                        pcmBuf[off] = (byte)(iL & 0xFF);
                        pcmBuf[off + 1] = (byte)((iL >> 8) & 0xFF);
                        pcmBuf[off + 2] = (byte)(iR & 0xFF);
                        pcmBuf[off + 3] = (byte)((iR >> 8) & 0xFF);
                    }
                    bw.Write(pcmBuf);
                    totalDataBytes += pcmBuf.Length;
                    writtenFrames += framesToWrite;
                }

                long nowMs = sw.ElapsedMilliseconds;
                if (nowMs - lastLevelMs >= 100)
                {
                    lastLevelMs = nowMs;
                    int pct = 0;
                    if (levelCount > 0)
                    {
                        double rms = Math.Sqrt(levelSumSq / levelCount);
                        pct = Math.Min(100, Math.Max(0, (int)Math.Round(rms * 320.0)));
                    }
                    levelSumSq = 0;
                    levelCount = 0;
                    Console.WriteLine("LEVEL:" + pct);
                    Console.Out.Flush();
                }

                Thread.Sleep(15);
            }

            try { sysClient.Stop(); } catch {}
            if (micClient != null) { try { micClient.Stop(); } catch {} }

            bw.Flush();
            WriteWavHeader(bw, targetRate, 2, 16, totalDataBytes);
            bw.Flush();
        }

        Console.WriteLine("SAVED:" + (44 + totalDataBytes));
        Console.Out.Flush();
        return 0;
    }
}
'@

Add-Type -TypeDefinition $csCode -Language CSharp
$includeMic = ($Mode -eq 'system_plus_mic')
[Environment]::Exit([WasapiLoopbackRecorder]::Run($OutPath, $includeMic))
