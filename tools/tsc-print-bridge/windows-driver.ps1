param(
    [Parameter(Mandatory=$true)][string]$PrinterName,
    [string]$BitmapPath,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
# Run as the interactive counter user. No SetPrinter, SetDevMode or registry writes.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class GrowFastDriver {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Document {
        public int size;
        public string name, output, dataType;
        public int flags;
    }

    [DllImport("winspool.drv", CharSet=CharSet.Unicode)]
    private static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults);
    [DllImport("winspool.drv")] private static extern bool ClosePrinter(IntPtr printer);
    [DllImport("winspool.drv", CharSet=CharSet.Unicode)]
    private static extern bool GetPrinter(IntPtr printer,int level,IntPtr buf,int size,out int used);
    [DllImport("gdi32.dll", CharSet=CharSet.Unicode)]
    private static extern IntPtr CreateDC(string driver,string device,string output,IntPtr mode);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern int GetDeviceCaps(IntPtr dc,int index);
    [DllImport("gdi32.dll", CharSet=CharSet.Unicode)]
    private static extern int StartDoc(IntPtr dc,ref Document doc);
    [DllImport("gdi32.dll")] private static extern int StartPage(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern int EndPage(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern int EndDoc(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern int AbortDoc(IntPtr dc);
    [DllImport("gdi32.dll")]
    private static extern int SetDIBitsToDevice(IntPtr dc,int x,int y,int width,int height,
        int sx,int sy,int first,int lines,byte[] data,byte[] info,int usage);

    private const int Side=320, PageBytes=12800;
    // The application and a two-colour top-down Windows DIB both use MSB first,
    // zero=black, one=white. A 40-byte scanline is already DWORD aligned.
    public static byte[] BitmapInfo() {
        byte[] h=new byte[48];
        BitConverter.GetBytes(40).CopyTo(h,0);
        BitConverter.GetBytes(Side).CopyTo(h,4);
        BitConverter.GetBytes(-Side).CopyTo(h,8);
        h[12]=1; h[14]=1;
        BitConverter.GetBytes(PageBytes).CopyTo(h,20);
        h[44]=h[45]=h[46]=255;
        return h;
    }

    public static void CheckGeometry(int dpiX,int dpiY,int width,int height) {
        // Seagull may round the paper size to 1/100 inch.
        if (dpiX!=203 || dpiY!=203 || Math.Abs(width-Side)>2 || Math.Abs(height-Side)>2)
            throw new InvalidOperationException("STOCK_MISMATCH");
    }

    public static string Profile { get; private set; }
    // Level 9 is the signed-in user's DEVMODE. A successful NULL result
    // means there is no per-user override. Only then consult level 8.
    // Pass the existing private Seagull data straight back to the same driver.
    private static IntPtr OpenContext(IntPtr printer,string name,int level) {
        int size;
        GetPrinter(printer,level,IntPtr.Zero,0,out size);
        if (size<IntPtr.Size || size>16777216) throw new InvalidOperationException("DEVMODE_READ");
        IntPtr buf=Marshal.AllocHGlobal(size);
        IntPtr dc=IntPtr.Zero;
        try {
            int used;
            if (!GetPrinter(printer,level,buf,size,out used)) throw new InvalidOperationException("DEVMODE_READ");
            IntPtr dm=Marshal.ReadIntPtr(buf);
            if (dm==IntPtr.Zero && level==9) return IntPtr.Zero;
            long offset=dm.ToInt64()-buf.ToInt64();
            if (offset<0 || offset>size-90) throw new InvalidOperationException("DEVMODE_READ");
            int len=(ushort)Marshal.ReadInt16(dm,68);
            if (len<90 || len+(ushort)Marshal.ReadInt16(dm,70)>size-offset)
                throw new InvalidOperationException("DEVMODE_READ");
            int fields=Marshal.ReadInt32(dm,72);
            // dmFormName is optional and can be generic for private Seagull stocks.
            string form="(not exposed)";
            if ((fields & 0x10000)!=0 && len>=166)
                form=Marshal.PtrToStringUni(IntPtr.Add(dm,102),32).Split('\0')[0];
            if (((fields & 1)!=0 && Marshal.ReadInt16(dm,76)!=1) ||
                ((fields & 16)!=0 && Marshal.ReadInt16(dm,84)!=100) ||
                ((fields & 256)!=0 && Marshal.ReadInt16(dm,86)!=1))
                throw new InvalidOperationException("STOCK_MISMATCH");
            dc=CreateDC("WINSPOOL",name,null,dm);
            if (dc==IntPtr.Zero) throw new InvalidOperationException("DRIVER_CONTEXT");
            CheckGeometry(GetDeviceCaps(dc,88),GetDeviceCaps(dc,90),GetDeviceCaps(dc,110),GetDeviceCaps(dc,111));
            Profile=(level==9 ? "Printing Preferences" : "Printing Defaults (no user override)") +
                " | Windows form: " + form + " | 203 dpi | " + GetDeviceCaps(dc,110) + " x " + GetDeviceCaps(dc,111) + " dots";
            return dc;
        } catch {
            if (dc!=IntPtr.Zero) DeleteDC(dc);
            throw;
        } finally { Marshal.FreeHGlobal(buf); }
    }

    public static int Submit(string name,byte[] pages) {
        IntPtr printer,dc=IntPtr.Zero;
        Profile=null;
        if (!OpenPrinter(name,out printer,IntPtr.Zero)) throw new InvalidOperationException("DRIVER_CONTEXT");
        try {
            dc=OpenContext(printer,name,9);
            if (dc==IntPtr.Zero) dc=OpenContext(printer,name,8);
            if (pages==null) return 0; // read-only check ends before StartDoc
            if (pages.Length==0 || pages.Length%PageBytes!=0) throw new ArgumentException("INVALID_BITMAP");
            byte[] info=BitmapInfo(), pixels=new byte[PageBytes];
            Document doc=new Document();
            doc.size=Marshal.SizeOf(typeof(Document));
            doc.name="GrowFast Garment Tags";
            int id=StartDoc(dc,ref doc);
            if (id<=0) throw new InvalidOperationException("START_FAILED");
            try {
                for (int pos=0;pos<pages.Length;pos+=PageBytes) {
                    Buffer.BlockCopy(pages,pos,pixels,0,PageBytes);
                    if (StartPage(dc)<=0) throw new InvalidOperationException("PAGE_START");
                    int x=-GetDeviceCaps(dc,112),y=-GetDeviceCaps(dc,113);
                    int rows=SetDIBitsToDevice(dc,x,y,Side,Side,0,0,0,Side,pixels,info,0);
                    if (rows!=Side || EndPage(dc)<=0) throw new InvalidOperationException("PAGE_FAILED");
                }
                if (EndDoc(dc)<=0) throw new InvalidOperationException("END_FAILED");
                return id;
            } catch { AbortDoc(dc); throw; }
        } finally {
            if (dc!=IntPtr.Zero) DeleteDC(dc);
            ClosePrinter(printer);
        }
    }
}
'@
try {
    $queue = Get-Printer | Where-Object Name -EQ $PrinterName
    if (!$queue -or $queue.DriverName -notmatch '\bTE[- ]?244\b' -or $queue.PortName -notmatch '^USB\d+$') { throw 'WRONG_QUEUE' }
    if ($CheckOnly) {
        Write-Output "Queue: $($queue.Name) | Driver: $($queue.DriverName) | Port: $($queue.PortName)"
        Write-Output "Windows status: $($queue.PrinterStatus) | Pending jobs: $($queue.JobCount)"
        [void][GrowFastDriver]::Submit($queue.Name,$null)
        Write-Output ([GrowFastDriver]::Profile)
        Write-Output 'Geometry OK. No job submitted. Media mode and hardware state require visual confirmation.'
        if ($queue.JobCount -gt 0 -or [int]$queue.PrinterStatus -ne 0) { throw 'QUEUE_BUSY' }
    } else {
        if ($queue.JobCount -gt 0 -or [int]$queue.PrinterStatus -ne 0) { throw 'QUEUE_BUSY' }
        $pages=[IO.File]::ReadAllBytes($BitmapPath)
        if (!$pages.Length) { throw 'INVALID_BITMAP' }
        $id=[GrowFastDriver]::Submit($queue.Name,$pages)
        Write-Output "SPOOL_JOB_ID=$id"
    }
} catch {
    $code=$_.Exception.GetBaseException().Message
    if ($code -notin 'STOCK_MISMATCH','DEVMODE_READ','DRIVER_CONTEXT','WRONG_QUEUE','QUEUE_BUSY','INVALID_BITMAP') {
        $code='SUBMISSION_UNCERTAIN'
    }
    if ($CheckOnly) {
        Write-Output 'STOP. Check did not pass. No job submitted.'
        if ($code -eq 'SUBMISSION_UNCERTAIN') { $code='CHECK_FAILED' }
    }
    Write-Output "DRIVER_ERROR=$code"
    exit 1
}
