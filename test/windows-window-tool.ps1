param(
    [Parameter(Mandatory = $true)][string]$Action,
    [Parameter(Mandatory = $true)][int]$TargetPid,
    [int]$X = 0,
    [int]$Y = 0,
    [int]$DX = 0,
    [int]$DY = 0,
    [string]$Out = ''
)

$source = @'
using System;
using System.Runtime.InteropServices;

public static class FloatWinTool
{
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int index);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }

    public static IntPtr Find(uint target)
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr h, IntPtr l)
        {
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (pid == target && IsWindowVisible(h)) { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static IntPtr MouseParam(int x, int y)
    {
        return (IntPtr)((y << 16) | (x & 0xffff));
    }

    public static void Click(IntPtr h, int x, int y)
    {
        IntPtr lp = MouseParam(x, y);
        SendMessage(h, 0x0201, (IntPtr)1, lp);
        SendMessage(h, 0x0202, IntPtr.Zero, lp);
    }

    public static void Drag(IntPtr h, int x, int y, int dx, int dy)
    {
        SendMessage(h, 0x0201, (IntPtr)1, MouseParam(x, y));
        SendMessage(h, 0x0200, (IntPtr)1, MouseParam(x + dx, y + dy));
        SendMessage(h, 0x0202, IntPtr.Zero, MouseParam(x + dx, y + dy));
    }
}
'@

Add-Type -TypeDefinition $source -Language CSharp
Add-Type -AssemblyName System.Windows.Forms

$h = [FloatWinTool]::Find([uint32]$TargetPid)
if ($h -eq [IntPtr]::Zero) {
    Write-Output '{"found":false}'
    exit 0
}

$rect = New-Object FloatWinTool+RECT
[void][FloatWinTool]::GetWindowRect($h, [ref]$rect)
$exStyle = [FloatWinTool]::GetWindowLongPtr($h, -20).ToInt64()
$workArea = [System.Windows.Forms.Screen]::FromHandle($h).WorkingArea

switch ($Action) {
    'info' {
        $info = @{
            found = $true
            hwnd = $h.ToInt64()
            x = $rect.L
            y = $rect.T
            width = $rect.R - $rect.L
            height = $rect.B - $rect.T
            topmost = (($exStyle -band 8) -ne 0)
            left = $workArea.Left
            top = $workArea.Top
            right = $workArea.Right
            bottom = $workArea.Bottom
        }
        $info | ConvertTo-Json -Compress
    }
    'click' {
        [FloatWinTool]::Click($h, $X, $Y)
        '{"ok":true}'
    }
    'drag' {
        [FloatWinTool]::Drag($h, $X, $Y, $DX, $DY)
        '{"ok":true}'
    }
    'move' {
        [void][FloatWinTool]::SetWindowPos($h, [IntPtr]::Zero, $X, $Y, 0, 0, 0x0001 -bor 0x0004 -bor 0x0010)
        '{"ok":true}'
    }
    'capture' {
        Add-Type -AssemblyName System.Drawing
        $width = $rect.R - $rect.L
        $height = $rect.B - $rect.T
        $bitmap = New-Object System.Drawing.Bitmap($width, $height)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $graphics.CopyFromScreen($rect.L, $rect.T, 0, 0, (New-Object System.Drawing.Size($width, $height)))
        $graphics.Dispose()
        $bitmap.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
        $bitmap.Dispose()
        (@{ ok = $true; path = $Out; width = $width; height = $height } | ConvertTo-Json -Compress)
    }
    'close' {
        [void][FloatWinTool]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
        '{"ok":true}'
    }
    default {
        '{"error":"unknown action"}'
    }
}
