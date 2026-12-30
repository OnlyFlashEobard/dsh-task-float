using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Windows.Forms;

namespace DshTaskFloat
{
    [DataContract]
    public sealed class OverlayState
    {
        [DataMember(Name = "schema")] public int Schema;
        [DataMember(Name = "updatedAt")] public long UpdatedAt;
        [DataMember(Name = "lang")] public string Lang;
        [DataMember(Name = "runningCount")] public int RunningCount;
        [DataMember(Name = "otherRunningText")] public string OtherRunningText;
        [DataMember(Name = "otherChips")] public ChipView[] OtherChips;
        [DataMember(Name = "labels")] public OverlayLabels Labels;
        [DataMember(Name = "primary")] public TaskView Primary;
        [DataMember(Name = "view")] public string View;
        [DataMember(Name = "items")] public TaskView[] Items;
        [DataMember(Name = "moreText")] public string MoreText;
    }

    [DataContract]
    public sealed class ChipView
    {
        [DataMember(Name = "kind")] public string Kind;
        [DataMember(Name = "count")] public int Count;
        [DataMember(Name = "text")] public string Text;
    }

    [DataContract]
    public sealed class OverlayLabels
    {
        [DataMember(Name = "appTitle")] public string AppTitle;
        [DataMember(Name = "emptyTitle")] public string EmptyTitle;
        [DataMember(Name = "emptyHint")] public string EmptyHint;
        [DataMember(Name = "waitingTitle")] public string WaitingTitle;
        [DataMember(Name = "waitingHint")] public string WaitingHint;
        [DataMember(Name = "footerHint")] public string FooterHint;
    }

    [DataContract]
    public sealed class TaskView
    {
        [DataMember(Name = "id")] public string Id;
        [DataMember(Name = "title")] public string Title;
        [DataMember(Name = "state")] public string State;
        [DataMember(Name = "attention")] public string Attention;
        [DataMember(Name = "statusLabel")] public string StatusLabel;
        [DataMember(Name = "phaseText")] public string PhaseText;
        [DataMember(Name = "metaLeft")] public string MetaLeft;
        [DataMember(Name = "metaRight")] public string MetaRight;
        [DataMember(Name = "percent")] public int Percent;
        [DataMember(Name = "elapsedText")] public string ElapsedText;
        [DataMember(Name = "preview")] public string Preview;
        [DataMember(Name = "turn")] public int Turn;
        [DataMember(Name = "step")] public int Step;
        [DataMember(Name = "toolCalls")] public int ToolCalls;
        [DataMember(Name = "toolDone")] public int ToolDone;
        [DataMember(Name = "todoTotal")] public int TodoTotal;
        [DataMember(Name = "todoDone")] public int TodoDone;
    }

    [DataContract]
    public sealed class WindowPreferences
    {
        [DataMember(Name = "version")] public int Version;
        [DataMember(Name = "x")] public int X;
        [DataMember(Name = "y")] public int Y;
        [DataMember(Name = "collapsed")] public bool Collapsed;
    }

    [DataContract]
    public sealed class ControlMessage
    {
        [DataMember(Name = "type")] public string Type;
        [DataMember(Name = "message")] public string Message;
        [DataMember(Name = "pid")] public int Pid;
        [DataMember(Name = "hwnd")] public long Hwnd;
        [DataMember(Name = "x")] public int X;
        [DataMember(Name = "y")] public int Y;
        [DataMember(Name = "collapsed")] public bool Collapsed;
        [DataMember(Name = "scale")] public double Scale;
        [DataMember(Name = "width")] public int Width;
        [DataMember(Name = "height")] public int Height;
        [DataMember(Name = "workX")] public int WorkX;
        [DataMember(Name = "workY")] public int WorkY;
        [DataMember(Name = "workW")] public int WorkW;
        [DataMember(Name = "workH")] public int WorkH;
    }

    public sealed class OverlayForm : Form
    {
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const int WS_EX_TOPMOST = 0x00000008;
        private const int WS_EX_LAYERED = 0x00080000;
        private const int ULW_ALPHA = 0x00000002;
        private const byte AC_SRC_OVER = 0x00;
        private const byte AC_SRC_ALPHA = 0x01;
        private const int BackgroundAlpha = 172;

        [StructLayout(LayoutKind.Sequential)]
        private struct NativePoint
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct NativeSize
        {
            public int Width;
            public int Height;
        }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        private struct BlendFunction
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UpdateLayeredWindow(
            IntPtr hwnd, IntPtr hdcDst, ref NativePoint pptDst, ref NativeSize psize,
            IntPtr hdcSrc, ref NativePoint pptSrc, int crKey, ref BlendFunction pblend, int dwFlags);

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern IntPtr CreateCompatibleDC(IntPtr hdc);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern IntPtr SelectObject(IntPtr hdc, IntPtr obj);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern bool DeleteObject(IntPtr obj);

        private static readonly Color ColBg = Color.FromArgb(24, 28, 37);
        private static readonly Color ColBgLift = Color.FromArgb(34, 40, 53);
        private static readonly Color ColBorder = Color.FromArgb(55, 64, 82);
        private static readonly Color ColBorderSoft = Color.FromArgb(43, 51, 67);
        private static readonly Color ColText = Color.FromArgb(244, 247, 252);
        private static readonly Color ColSub = Color.FromArgb(177, 188, 207);
        private static readonly Color ColMuted = Color.FromArgb(125, 139, 162);
        private static readonly Color ColTrack = Color.FromArgb(44, 52, 68);
        private static readonly Color ColAccent = Color.FromArgb(99, 137, 255);
        private static readonly Color ColSuccess = Color.FromArgb(66, 213, 159);
        private static readonly Color ColError = Color.FromArgb(255, 112, 128);
        private static readonly Color ColWarning = Color.FromArgb(247, 190, 95);
        private static readonly Color ColIdle = Color.FromArgb(143, 153, 174);

        private readonly string statePath;
        private readonly int hostPid;
        private readonly DataContractJsonSerializer serializer = new DataContractJsonSerializer(typeof(OverlayState));
        private static readonly DataContractJsonSerializer ControlSerializer = new DataContractJsonSerializer(typeof(ControlMessage));
        private static readonly object ControlGate = new object();
        private readonly Timer timer = new Timer();
        private readonly Timer saveTimer = new Timer();
        private readonly float scale;
        private readonly Font fontAppTitle;
        private readonly Font fontTitle;
        private readonly Font fontEmptyTitle;
        private readonly Font fontStatus;
        private readonly Font fontPhase;
        private readonly Font fontMeta;
    private readonly Font fontPreview;
    private readonly Font fontCount;
    private readonly Font fontRowTitle;
        private readonly DateTime startedUtc = DateTime.UtcNow;
        private readonly float expandedTaskHeight;
        private readonly float expandedEmptyHeight;
        private readonly float collapsedHeight;

        private OverlayState state;
        private bool collapsed;
        private bool dragging;
        private bool dragMoved;
        private Point dragStartScreen;
        private Point dragWindowStart;
        private DateTime lastReadAttempt = DateTime.MinValue;
        private DateTime lastGoodRead = DateTime.MinValue;
        private DateTime missingSince = DateTime.MinValue;
        private DateTime lastHostCheck = DateTime.MinValue;
        private DateTime lastWatcherReload = DateTime.MinValue;
        private FileSystemWatcher stateWatcher;
        private bool readySignaled;
        private bool userCloseSent;
        private bool savedPrefsLoaded;
        private int savedX;
        private int savedY;
        private bool hoverClose;
        private bool hoverFold;
        private RectangleF closeRect;
        private RectangleF foldRect;

        public OverlayForm(string statePath, int hostPid = 0, int startX = 0, int startY = 0, bool hasStartPosition = false, bool startCollapsed = false)
        {
            this.statePath = statePath;
            this.hostPid = hostPid;
            savedX = startX;
            savedY = startY;
            savedPrefsLoaded = hasStartPosition;
            collapsed = startCollapsed;
            using (Graphics probe = Graphics.FromHwnd(IntPtr.Zero))
            {
                scale = Math.Max(1f, probe.DpiX / 96f);
            }

            expandedTaskHeight = S(166f);
            expandedEmptyHeight = S(126f);
            collapsedHeight = S(46f);

            fontAppTitle = MakeFont(11.5f, FontStyle.Bold);
            fontTitle = MakeFont(16f, FontStyle.Bold);
            fontEmptyTitle = MakeFont(15.5f, FontStyle.Bold);
            fontStatus = MakeFont(11f, FontStyle.Bold);
            fontPhase = MakeFont(12f, FontStyle.Regular);
            fontMeta = MakeFont(10.8f, FontStyle.Regular);
            fontPreview = MakeFont(11.4f, FontStyle.Regular);
            fontCount = MakeFont(10.5f, FontStyle.Bold);
            fontRowTitle = MakeFont(12.5f, FontStyle.Bold);

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            BackColor = ColBg;
            Text = "DSH Task float";
            AccessibleName = "DSH Task float";
            AccessibleDescription = "Always-on-top DeepSeek Harness task progress monitor";
            DoubleBuffered = true;
            Width = (int)Math.Round(S(440f));
            Height = (int)Math.Round(expandedEmptyHeight);
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Opaque, true);
            UpdateStyles();

            if (File.Exists(statePath))
            {
                try
                {
                    state = ReadStateFile();
                    if (state != null)
                    {
                        lastGoodRead = DateTime.UtcNow;
                    }
                }
                catch
                {
                    state = null;
                }
            }

            int targetHeight = (int)Math.Round(DesiredHeight());
            if (savedPrefsLoaded)
            {
                Bounds = ClampToVisibleArea(new Rectangle(savedX, savedY, Width, targetHeight));
            }
            else
            {
                Rectangle area = Screen.PrimaryScreen.WorkingArea;
                int margin = (int)Math.Round(S(24f));
                Bounds = ClampToVisibleArea(new Rectangle(area.Right - Width - margin, area.Bottom - targetHeight - margin, Width, targetHeight));
            }
            UpdateButtonRects();
            ApplyRegion();

            timer.Interval = 1000;
            timer.Tick += OnTimerTick;
            saveTimer.Interval = 300;
            saveTimer.Tick += OnSaveTimerTick;
            Shown += OnShownOverlay;
            FormClosing += OnFormClosingOverlay;
            FormClosed += OnFormClosedOverlay;
            Load += OnLoadOverlay;
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST | WS_EX_LAYERED;
                return cp;
            }
        }

        public static void EnableDpiAwareness()
        {
            try
            {
                SetProcessDpiAwarenessContext(new IntPtr(-4));
                return;
            }
            catch
            {
                // Older Windows builds only provide the system-DPI API.
            }
            try
            {
                SetProcessDPIAware();
            }
            catch
            {
                // WinForms still works at the fallback scale.
            }
        }

        private float S(float logicalPixels)
        {
            return logicalPixels * scale;
        }

        private Font MakeFont(float logicalPixels, FontStyle style)
        {
            return new Font("Microsoft YaHei UI", S(logicalPixels), style, GraphicsUnit.Pixel);
        }

        private void OnLoadOverlay(object sender, EventArgs e)
        {
            ApplyRegion();
            SetupStateWatcher();
            Redraw();
        }

        private void OnShownOverlay(object sender, EventArgs e)
        {
            if (state == null) TryLoadState(DateTime.UtcNow);
            if (state == null)
            {
                WriteControl(new ControlMessage { Type = "error", Message = "Could not read the initial task state." });
                BeginInvoke(new Action(Close));
                return;
            }
            UpdateTimerInterval();
            timer.Start();
            SignalReady();
            Redraw();
        }

        private void OnFormClosingOverlay(object sender, FormClosingEventArgs e)
        {
            try
            {
                if (!userCloseSent)
                {
                    userCloseSent = true;
                    EmitPreferences();
                    WriteControl(new ControlMessage { Type = "user-close" });
                }
            }
            catch
            {
                // Closing must never be blocked by preference persistence.
            }
        }

        private void OnFormClosedOverlay(object sender, FormClosedEventArgs e)
        {
            timer.Stop();
            timer.Dispose();
            saveTimer.Stop();
            saveTimer.Dispose();
            if (stateWatcher != null)
            {
                try
                {
                    stateWatcher.EnableRaisingEvents = false;
                    stateWatcher.Dispose();
                }
                catch
                {
                    // The watcher may already have been disposed by the OS.
                }
                stateWatcher = null;
            }
        }

        private void SignalReady()
        {
            if (readySignaled) return;
            readySignaled = true;
            Rectangle workArea = WorkingAreaFor(Bounds);
            WriteControl(new ControlMessage
            {
                Type = "ready",
                Pid = Process.GetCurrentProcess().Id,
                Hwnd = IsHandleCreated ? Handle.ToInt64() : 0,
                X = Left,
                Y = Top,
                Width = Width,
                Height = Height,
                Collapsed = collapsed,
                Scale = scale,
                WorkX = workArea.X,
                WorkY = workArea.Y,
                WorkW = workArea.Width,
                WorkH = workArea.Height,
            });
        }

        internal static void WriteControl(ControlMessage payload)
        {
            try
            {
                string json;
                using (MemoryStream stream = new MemoryStream())
                {
                    ControlSerializer.WriteObject(stream, payload);
                    json = Encoding.UTF8.GetString(stream.ToArray());
                }
                lock (ControlGate)
                {
                    Console.Out.WriteLine(json);
                    Console.Out.Flush();
                }
            }
            catch
            {
                // The host times out if a ready control message cannot be written.
            }
        }

        private void UpdateTimerInterval()
        {
            int desired = NeedsProgressAnimation() ? 100 : 1000;
            if (timer.Interval != desired) timer.Interval = desired;
        }

        private bool NeedsProgressAnimation()
        {
            if (collapsed || state == null) return false;
            if (state.View == "list")
            {
                if (state.Items == null) return false;
                for (int i = 0; i < state.Items.Length; i++)
                {
                    TaskView item = state.Items[i];
                    if (item != null && item.State == "running" && item.Percent < 0) return true;
                }
                return false;
            }
            return state.Primary != null
                && state.Primary.State == "running"
                && state.Primary.Percent < 0;
        }

        private void OnSaveTimerTick(object sender, EventArgs e)
        {
            saveTimer.Stop();
            EmitPreferences();
        }

        protected override void OnMove(EventArgs e)
        {
            base.OnMove(e);
            if (readySignaled)
            {
                saveTimer.Stop();
                saveTimer.Start();
            }
        }

        private bool IsHostAlive()
        {
            if (hostPid <= 0) return true;
            const uint SYNCHRONIZE = 0x00100000;
            const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
            IntPtr handle = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)hostPid);
            if (handle == IntPtr.Zero)
            {
                // Access denied still means the process exists; only an invalid PID is dead.
                return System.Runtime.InteropServices.Marshal.GetLastWin32Error() == 5;
            }
            try
            {
                return WaitForSingleObject(handle, 0) == 0x102; // WAIT_TIMEOUT means still running.
            }
            finally
            {
                CloseHandle(handle);
            }
        }

        private void OnTimerTick(object sender, EventArgs e)
        {
            DateTime now = DateTime.UtcNow;

            if (hostPid > 0 && (now - lastHostCheck).TotalMilliseconds >= 2000)
            {
                lastHostCheck = now;
                if (!IsHostAlive())
                {
                    Close();
                    return;
                }
            }

            int readEveryMs = timer.Interval >= 900 ? 2000 : 1000;
            if ((now - lastReadAttempt).TotalMilliseconds >= readEveryMs)
            {
                lastReadAttempt = now;
                TryLoadState(now);
                UpdateTimerInterval();
            }

            if (state == null)
            {
                if ((now - startedUtc).TotalSeconds > 12.0) Close();
                return;
            }

            if (NeedsProgressAnimation())
            {
                Redraw();
            }
        }

        private void SetupStateWatcher()
        {
            try
            {
                string directory = Path.GetDirectoryName(statePath);
                string file = Path.GetFileName(statePath);
                if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory)) return;
                stateWatcher = new FileSystemWatcher(directory, file);
                stateWatcher.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.Size | NotifyFilters.CreationTime;
                stateWatcher.Changed += OnStateFileEvent;
                stateWatcher.Created += OnStateFileEvent;
                stateWatcher.Deleted += OnStateFileEvent;
                stateWatcher.Renamed += OnStateFileRenamed;
                stateWatcher.EnableRaisingEvents = true;
            }
            catch
            {
                if (stateWatcher != null)
                {
                    try { stateWatcher.Dispose(); } catch { }
                }
                stateWatcher = null;
            }
        }

        private void OnStateFileEvent(object sender, FileSystemEventArgs e)
        {
            QueueWatcherReload();
        }

        private void OnStateFileRenamed(object sender, RenamedEventArgs e)
        {
            QueueWatcherReload();
        }

        private void QueueWatcherReload()
        {
            if (!IsHandleCreated || IsDisposed) return;
            try
            {
                BeginInvoke(new Action(OnStateFileChanged));
            }
            catch
            {
                // The form may be closing.
            }
        }

        private void OnStateFileChanged()
        {
            if (IsDisposed) return;
            DateTime now = DateTime.UtcNow;
            if ((now - lastWatcherReload).TotalMilliseconds < 35) return;
            lastWatcherReload = now;
            lastReadAttempt = now;
            TryLoadState(now);
            UpdateTimerInterval();
        }

        private void EmitPreferences()
        {
            saveTimer.Stop();
            WriteControl(new ControlMessage { Type = "prefs", X = Left, Y = Top, Collapsed = collapsed });
        }

        private static Rectangle WorkingAreaFor(Rectangle rect)
        {
            long bestIntersection = -1;
            Rectangle best = Screen.PrimaryScreen.WorkingArea;
            foreach (Screen screen in Screen.AllScreens)
            {
                Rectangle overlap = Rectangle.Intersect(rect, screen.WorkingArea);
                long area = (long)overlap.Width * overlap.Height;
                if (area > bestIntersection)
                {
                    bestIntersection = area;
                    best = screen.WorkingArea;
                }
            }
            if (bestIntersection > 0) return best;

            double bestDistance = double.MaxValue;
            foreach (Screen screen in Screen.AllScreens)
            {
                Rectangle area = screen.WorkingArea;
                double dx = Math.Max(0, Math.Max(area.Left - rect.Right, rect.Left - area.Right));
                double dy = Math.Max(0, Math.Max(area.Top - rect.Bottom, rect.Top - area.Bottom));
                double distance = dx * dx + dy * dy;
                if (distance < bestDistance)
                {
                    bestDistance = distance;
                    best = area;
                }
            }
            return best;
        }

        private static Rectangle ClampToVisibleArea(Rectangle rect)
        {
            Rectangle area = WorkingAreaFor(rect);
            int width = Math.Min(rect.Width, area.Width);
            int height = Math.Min(rect.Height, area.Height);
            int x = Math.Max(area.Left, Math.Min(area.Right - width, rect.X));
            int y = Math.Max(area.Top, Math.Min(area.Bottom - height, rect.Y));
            return new Rectangle(x, y, width, height);
        }

        private void TryLoadState(DateTime now)
        {
            if (!File.Exists(statePath))
            {
                if (missingSince == DateTime.MinValue) missingSince = now;
                if (state != null && (now - missingSince).TotalSeconds > 2.0) Close();
                return;
            }
            missingSince = DateTime.MinValue;
            try
            {
                OverlayState loaded = ReadStateFile();
                if (loaded == null) return;
                state = loaded;
                lastGoodRead = now;
            }
            catch
            {
                // The host replaces the file atomically; ignore an in-between read.
                return;
            }

            ResizeForState();
            UpdateTimerInterval();
            Redraw();
        }

        private OverlayState ReadStateFile()
        {
            using (FileStream stream = new FileStream(statePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                return (OverlayState)serializer.ReadObject(stream);
            }
        }

        /** Render the real paint path into a transparent PNG for local verification. */
        public void SaveSnapshot(string pngPath, bool startCollapsed)
        {
            collapsed = startCollapsed;
            try
            {
                if (File.Exists(statePath)) state = ReadStateFile();
            }
            catch
            {
                state = null;
            }
            ResizeForState();
            UpdateButtonRects();
            ApplyRegion();
            string directory = Path.GetDirectoryName(pngPath);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            using (Bitmap bitmap = new Bitmap(Width, Height, PixelFormat.Format32bppArgb))
            using (Graphics graphics = Graphics.FromImage(bitmap))
            {
                graphics.Clear(Color.Transparent);
                RenderSurface(graphics);
                bitmap.Save(pngPath, ImageFormat.Png);
            }
        }

        private float DesiredHeight()
        {
            if (collapsed) return collapsedHeight;
            if (state == null) return expandedEmptyHeight;
            if (state.View == "list")
            {
                int count = state.Items == null ? 0 : state.Items.Length;
                if (count == 0) return expandedEmptyHeight;
                float height = S(40f) + count * S(56f) + S(8f);
                if (!string.IsNullOrEmpty(state.MoreText)) height += S(22f);
                return height;
            }
            if (state.Primary == null) return expandedEmptyHeight;
            return expandedTaskHeight;
        }

        private void ResizeForState()
        {
            int desired = (int)Math.Round(DesiredHeight());
            if (Height != desired)
            {
                int bottom = Bottom;
                Rectangle target = new Rectangle(Left, bottom - desired, Width, desired);
                Bounds = ClampToVisibleArea(target);
                UpdateButtonRects();
                ApplyRegion();
            }
        }

        private void ToggleCollapsed()
        {
            collapsed = !collapsed;
            ResizeForState();
            UpdateTimerInterval();
            EmitPreferences();
            Redraw();
        }

        private void UpdateButtonRects()
        {
            float size = S(22f);
            float y = collapsed ? (Height - size) / 2f : S(9f);
            closeRect = new RectangleF(Width - S(12f) - size, y, size, size);
            foldRect = new RectangleF(closeRect.X - S(4f) - size, y, size, size);
        }

        private static GraphicsPath RoundRect(RectangleF rect, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            float d = Math.Min(radius * 2f, Math.Min(rect.Width, rect.Height));
            if (d <= 0.5f)
            {
                path.AddRectangle(rect);
                path.CloseFigure();
                return path;
            }
            path.AddArc(rect.X, rect.Y, d, d, 180f, 90f);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270f, 90f);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0f, 90f);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90f, 90f);
            path.CloseFigure();
            return path;
        }

        private void ApplyRegion()
        {
            using (GraphicsPath path = RoundRect(new RectangleF(0f, 0f, Width, Height), S(14f)))
            {
                Region old = Region;
                Region = new Region(path);
                if (old != null) old.Dispose();
            }
        }

        private static Color ForState(string state)
        {
            switch (state)
            {
                case "running": return ColAccent;
                case "completed": return ColSuccess;
                case "error": return ColError;
                case "blocked":
                case "warning": return ColWarning;
                case "cancelled": return ColIdle;
                default: return ColIdle;
            }
        }

        private static Color ForTask(TaskView task)
        {
            if (task != null && !string.IsNullOrEmpty(task.Attention)) return ColWarning;
            return ForState(task != null ? task.State : null);
        }

        private static Color Alpha(Color color, int alpha)
        {
            return Color.FromArgb(Math.Max(0, Math.Min(255, alpha)), color.R, color.G, color.B);
        }

        private static void FillRound(Graphics g, Brush brush, RectangleF rect, float radius)
        {
            using (GraphicsPath path = RoundRect(rect, radius))
            {
                g.FillPath(brush, path);
            }
        }

        private static void DrawRound(Graphics g, Pen pen, RectangleF rect, float radius)
        {
            using (GraphicsPath path = RoundRect(rect, radius))
            {
                g.DrawPath(pen, path);
            }
        }

        private static float MeasureText(Graphics g, string text, Font font)
        {
            if (string.IsNullOrEmpty(text)) return 0f;
            using (StringFormat format = new StringFormat(StringFormat.GenericTypographic))
            {
                format.FormatFlags |= StringFormatFlags.NoWrap;
                return g.MeasureString(text, font, new PointF(0f, 0f), format).Width;
            }
        }

        private static void DrawRow(Graphics g, string text, Font font, Color color, float x, float y, float width, float height, StringAlignment alignment)
        {
            if (string.IsNullOrEmpty(text) || width <= 1f || height <= 1f) return;
            using (SolidBrush brush = new SolidBrush(color))
            using (StringFormat format = new StringFormat(StringFormat.GenericTypographic))
            {
                format.Alignment = alignment;
                format.LineAlignment = StringAlignment.Center;
                format.Trimming = StringTrimming.EllipsisCharacter;
                format.FormatFlags |= StringFormatFlags.NoWrap;
                g.DrawString(text, font, brush, new RectangleF(x, y, width, height), format);
            }
        }

        private void DrawBrandMark(Graphics g, float x, float y, float size)
        {
            RectangleF box = new RectangleF(x, y, size, size);
            using (SolidBrush bg = new SolidBrush(ColAccent))
            {
                FillRound(g, bg, box, size * 0.29f);
            }
            using (Pen pen = new Pen(Color.FromArgb(238, 244, 255), S(1.45f)))
            using (SolidBrush fill = new SolidBrush(Color.White))
            {
                float w = size * 0.56f;
                float h = size * 0.42f;
                RectangleF back = new RectangleF(x + size * 0.20f, y + size * 0.24f, w, h);
                DrawRound(g, pen, back, size * 0.10f);
                RectangleF front = new RectangleF(x + size * 0.48f, y + size * 0.46f, size * 0.34f, size * 0.29f);
                FillRound(g, fill, front, size * 0.08f);
                using (Pen inner = new Pen(Alpha(ColAccent, 235), S(1.15f)))
                {
                    g.DrawLine(inner, front.X + size * 0.09f, front.Y + size * 0.13f, front.Right - size * 0.09f, front.Y + size * 0.13f);
                }
            }
        }

        private void DrawButtonGlyphs(Graphics g, bool close, bool hover)
        {
            RectangleF r = close ? closeRect : foldRect;
            if (hover)
            {
                Color tint = close ? ColError : ColSub;
                using (SolidBrush b = new SolidBrush(Alpha(tint, close ? 34 : 24)))
                {
                    FillRound(g, b, r, S(7f));
                }
            }
            Color ink = hover ? (close ? ColError : ColText) : ColMuted;
            using (Pen pen = new Pen(ink, S(1.65f)))
            {
                pen.StartCap = LineCap.Round;
                pen.EndCap = LineCap.Round;
                float cx = r.X + r.Width / 2f;
                float cy = r.Y + r.Height / 2f;
                if (close)
                {
                    float d = S(4.4f);
                    g.DrawLine(pen, cx - d, cy - d, cx + d, cy + d);
                    g.DrawLine(pen, cx + d, cy - d, cx - d, cy + d);
                }
                else if (collapsed)
                {
                    float w = S(4.8f);
                    float h = S(2.6f);
                    g.DrawLines(pen, new PointF[] {
                        new PointF(cx - w, cy + h),
                        new PointF(cx, cy - h),
                        new PointF(cx + w, cy + h),
                    });
                }
                else
                {
                    float w = S(4.8f);
                    g.DrawLine(pen, cx - w, cy, cx + w, cy);
                }
            }
        }

        private static Color ChipColor(string kind)
        {
            switch (kind)
            {
                case "approval":
                case "answer":
                case "ended": return ColWarning;
                case "error": return ColError;
                case "completed": return ColSuccess;
                case "running": return ColAccent;
                default: return ColSub;
            }
        }

        private List<ChipView> HeaderChips()
        {
            List<ChipView> chips = new List<ChipView>();
            if (state != null && state.OtherChips != null)
            {
                foreach (ChipView chip in state.OtherChips)
                {
                    if (chip != null && !string.IsNullOrEmpty(chip.Text)) chips.Add(chip);
                }
            }
            if (chips.Count == 0 && state != null && !string.IsNullOrEmpty(state.OtherRunningText))
            {
                chips.Add(new ChipView { Kind = "running", Count = state.RunningCount, Text = state.OtherRunningText });
            }
            return chips;
        }

        private float ChipWidth(Graphics g, ChipView chip)
        {
            return Math.Min(S(146f), MeasureText(g, chip.Text, fontMeta) + S(16f));
        }

        private void DrawChip(Graphics g, ChipView chip, float x, float cy, float width, float height)
        {
            Color color = ChipColor(chip.Kind);
            RectangleF pill = new RectangleF(x, cy - height / 2f, width, height);
            using (SolidBrush bg = new SolidBrush(Alpha(color, 30)))
            using (Pen border = new Pen(Alpha(color, 96), S(1f)))
            {
                FillRound(g, bg, pill, height / 2f);
                DrawRound(g, border, pill, height / 2f);
            }
            DrawRow(g, chip.Text, fontMeta, color, pill.X + S(8f), pill.Y, pill.Width - S(16f), pill.Height, StringAlignment.Center);
        }

        private void DrawHeaderChrome(Graphics g)
        {
            OverlayLabels labels = state != null && state.Labels != null ? state.Labels : new OverlayLabels();
            string appTitle = !string.IsNullOrEmpty(labels.AppTitle) ? labels.AppTitle : "Task float";
            float titleX = S(44f);
            float titleY = S(6f);
            float titleHeight = S(27f);
            float titleW = MeasureText(g, appTitle, fontAppTitle) + S(2f);
            float rightLimit = foldRect.X - S(8f);
            List<ChipView> chips = HeaderChips();
            float gap = S(4f);
            float chipHeight = S(22f);
            float chipCy = foldRect.Y + foldRect.Height / 2f;
            float[] widths = new float[chips.Count];
            float totalChipWidth = 0f;
            for (int i = 0; i < chips.Count; i++)
            {
                widths[i] = ChipWidth(g, chips[i]);
                totalChipWidth += widths[i] + (i > 0 ? gap : 0f);
            }
            float withTitleStart = titleX + titleW + S(10f);
            bool showTitle = withTitleStart + totalChipWidth <= rightLimit;
            float chipStart = showTitle ? withTitleStart : titleX;
            if (!showTitle && chips.Count == 0) showTitle = true;
            int chipCount = chips.Count;
            while (chipCount > 1)
            {
                float used = 0f;
                for (int i = 0; i < chipCount; i++) used += widths[i] + (i > 0 ? gap : 0f);
                if (chipStart + used <= rightLimit) break;
                chipCount -= 1;
            }

            DrawBrandMark(g, S(16f), S(9.5f), S(20f));
            if (showTitle)
            {
                DrawRow(g, appTitle, fontAppTitle, ColSub, titleX, titleY, titleW, titleHeight, StringAlignment.Near);
            }
            float x = chipStart;
            for (int i = 0; i < chipCount; i++)
            {
                if (x + widths[i] > rightLimit) break;
                DrawChip(g, chips[i], x, chipCy, widths[i], chipHeight);
                x += widths[i] + gap;
            }
            DrawButtonGlyphs(g, true, hoverClose);
            DrawButtonGlyphs(g, false, hoverFold);
        }

        private void DrawProgressBar(Graphics g, TaskView task, Color stateColor, float x, float y, float width, float height)
        {
            RectangleF track = new RectangleF(x, y, width, height);
            using (SolidBrush trackBrush = new SolidBrush(ColTrack))
            {
                FillRound(g, trackBrush, track, height / 2f);
            }
            bool indeterminate = task.State == "running" && task.Percent < 0;
            using (GraphicsPath clip = RoundRect(track, height / 2f))
            {
                GraphicsState saved = g.Save();
                g.SetClip(clip, CombineMode.Intersect);
                if (indeterminate)
                {
                    float phase = (Environment.TickCount % 1500) / 1500f;
                    float segW = Math.Max(S(42f), width * 0.30f);
                    float sx = x - segW + (width + segW) * phase;
                    using (LinearGradientBrush brush = new LinearGradientBrush(
                        new PointF(sx, y), new PointF(sx + segW, y),
                        Alpha(stateColor, 40), stateColor))
                    {
                        ColorBlend blend = new ColorBlend(3);
                        blend.Colors = new Color[] { Alpha(stateColor, 28), stateColor, Alpha(stateColor, 28) };
                        blend.Positions = new float[] { 0f, 0.5f, 1f };
                        brush.InterpolationColors = blend;
                        g.FillRectangle(brush, sx, y, segW, height);
                    }
                }
                else
                {
                    float ratio = 0f;
                    if (task.Percent >= 0) ratio = Math.Max(0f, Math.Min(1f, task.Percent / 100f));
                    else if (task.State == "completed") ratio = 1f;
                    if (ratio > 0f)
                    {
                        using (SolidBrush fill = new SolidBrush(stateColor))
                        {
                            g.FillRectangle(fill, x, y, Math.Max(height, width * ratio), height);
                        }
                    }
                }
                g.Restore(saved);
            }
        }

        private void PaintExpanded(Graphics g)
        {
            OverlayLabels labels = state.Labels ?? new OverlayLabels();
            DrawHeaderChrome(g);
            if (state.View == "list")
            {
                PaintList(g, labels);
                return;
            }
            if (state.Primary == null)
            {
                DrawRow(g, labels.EmptyTitle, fontEmptyTitle, ColText, S(18f), S(43f), Width - S(36f), S(32f), StringAlignment.Center);
                DrawRow(g, labels.EmptyHint, fontPhase, ColSub, S(24f), S(77f), Width - S(48f), S(24f), StringAlignment.Center);
                return;
            }

            TaskView task = state.Primary;
            Color stateColor = ForTask(task);
            float pad = S(16f);
            string statusText = string.IsNullOrEmpty(task.StatusLabel) ? task.State : task.StatusLabel;
            float statusW = Math.Min(Width * 0.34f, MeasureText(g, statusText, fontStatus) + S(32f));
            RectangleF pill = new RectangleF(Width - pad - statusW, S(36f), statusW, S(24f));
            using (SolidBrush fill = new SolidBrush(Alpha(stateColor, 30)))
            using (Pen border = new Pen(Alpha(stateColor, 102), S(1f)))
            using (SolidBrush dot = new SolidBrush(stateColor))
            {
                FillRound(g, fill, pill, pill.Height / 2f);
                DrawRound(g, border, pill, pill.Height / 2f);
                float dotSize = S(6f);
                g.FillEllipse(dot, pill.X + S(10f), pill.Y + (pill.Height - dotSize) / 2f, dotSize, dotSize);
            }
            DrawRow(g, statusText, fontStatus, stateColor, pill.X + S(20f), pill.Y, pill.Width - S(28f), pill.Height, StringAlignment.Near);
            DrawRow(g, task.Title, fontTitle, ColText, pad, S(32f), pill.X - pad - S(10f), S(31f), StringAlignment.Near);

            float elapsedW = Math.Min(S(126f), Math.Max(S(44f), MeasureText(g, task.ElapsedText, fontMeta) + S(4f)));
            DrawRow(g, task.PhaseText, fontPhase, ColSub, pad, S(63f), Width - pad * 2f - elapsedW - S(8f), S(23f), StringAlignment.Near);
            DrawRow(g, task.ElapsedText, fontMeta, ColMuted, Width - pad - elapsedW, S(63f), elapsedW, S(23f), StringAlignment.Far);

            DrawProgressBar(g, task, stateColor, pad, S(91f), Width - pad * 2f, S(6f));
            DrawRow(g, task.MetaLeft, fontMeta, ColSub, pad, S(102f), (Width - pad * 2f) * 0.56f, S(20f), StringAlignment.Near);
            DrawRow(g, task.MetaRight, fontMeta, ColMuted, pad + (Width - pad * 2f) * 0.54f, S(102f), (Width - pad * 2f) * 0.46f, S(20f), StringAlignment.Far);

            if (!string.IsNullOrEmpty(task.Preview))
            {
                DrawRow(g, task.Preview, fontPreview, ColSub, pad, S(126f), Width - pad * 2f, S(23f), StringAlignment.Near);
            }
            else
            {
                DrawRow(g, labels.FooterHint, fontMeta, ColMuted, pad, S(126f), Width - pad * 2f, S(23f), StringAlignment.Near);
            }
        }

        private void PaintList(Graphics g, OverlayLabels labels)
        {
            TaskView[] items = state.Items ?? new TaskView[0];
            if (items.Length == 0)
            {
                DrawRow(g, labels.EmptyTitle, fontEmptyTitle, ColText, S(18f), S(43f), Width - S(36f), S(32f), StringAlignment.Center);
                DrawRow(g, labels.EmptyHint, fontPhase, ColSub, S(24f), S(77f), Width - S(48f), S(24f), StringAlignment.Center);
                return;
            }
            float pad = S(14f);
            float pitch = S(56f);
            float y = S(40f);
            for (int i = 0; i < items.Length; i++)
            {
                if (items[i] != null) DrawListRow(g, items[i], pad, y, Width - pad * 2f, pitch - S(6f));
                y += pitch;
            }
            if (!string.IsNullOrEmpty(state.MoreText))
            {
                DrawRow(g, state.MoreText, fontMeta, ColMuted, pad, y, Width - pad * 2f, S(20f), StringAlignment.Center);
            }
        }

        private void DrawListRow(Graphics g, TaskView task, float x, float y, float width, float height)
        {
            Color color = ForTask(task);
            RectangleF rect = new RectangleF(x, y, width, height);
            using (SolidBrush bg = new SolidBrush(ColBgLift))
            using (Pen border = new Pen(ColBorderSoft, S(1f)))
            {
                FillRound(g, bg, rect, S(8f));
                DrawRound(g, border, rect, S(8f));
            }
            float dot = S(7f);
            float dotX = x + S(10f);
            float titleX = dotX + dot + S(8f);
            float rightPad = S(10f);
            string elapsed = task.ElapsedText ?? string.Empty;
            float elapsedW = Math.Min(S(96f), Math.Max(S(34f), MeasureText(g, elapsed, fontMeta) + S(4f)));
            using (SolidBrush dotBrush = new SolidBrush(color))
            {
                g.FillEllipse(dotBrush, dotX, y + S(11f), dot, dot);
            }
            DrawRow(g, task.Title ?? string.Empty, fontRowTitle, ColText, titleX, y + S(3f),
                width - (titleX - x) - elapsedW - rightPad - S(6f), S(21f), StringAlignment.Near);
            DrawRow(g, elapsed, fontMeta, ColMuted, x + width - rightPad - elapsedW, y + S(3f),
                elapsedW, S(21f), StringAlignment.Far);
            string status = string.IsNullOrEmpty(task.StatusLabel) ? (task.State ?? string.Empty) : task.StatusLabel;
            string phase = task.PhaseText ?? string.Empty;
            string left = string.IsNullOrEmpty(phase) ? status : status + " · " + phase;
            string right = task.MetaRight ?? string.Empty;
            float rightW = Math.Min(S(138f), Math.Max(S(40f), MeasureText(g, right, fontMeta) + S(4f)));
            DrawRow(g, left, fontMeta, color, titleX, y + S(24f),
                width - (titleX - x) - rightW - rightPad - S(6f), S(16f), StringAlignment.Near);
            DrawRow(g, right, fontMeta, ColMuted, x + width - rightPad - rightW, y + S(24f),
                rightW, S(16f), StringAlignment.Far);
            DrawProgressBar(g, task, color, titleX, y + height - S(9f), width - (titleX - x) - rightPad, S(4f));
        }

        private void PaintCollapsed(Graphics g)
        {
            OverlayLabels labels = state != null && state.Labels != null ? state.Labels : new OverlayLabels();
            TaskView task = state != null ? state.Primary : null;
            Color stateColor = task != null ? ForTask(task) : ColIdle;
            float cy = Height / 2f;
            DrawBrandMark(g, S(12f), cy - S(10f), S(20f));
            float dotSize = S(6.5f);
            if (task != null)
            {
                using (SolidBrush dot = new SolidBrush(stateColor))
                {
                    g.FillEllipse(dot, S(41f), cy - dotSize / 2f, dotSize, dotSize);
                }
            }
            float rightLimit = foldRect.X - S(8f);
            float titleX = task != null ? S(53f) : S(42f);
            float titleRight = rightLimit;
            string trailing = string.Empty;
            float trailingW = 0f;
            if (task != null)
            {
                if (!string.IsNullOrEmpty(task.Attention))
                {
                    trailing = task.StatusLabel ?? string.Empty;
                }
                else if (task.State == "running")
                {
                    trailing = task.Percent >= 0 ? task.Percent + "%" : (task.StatusLabel ?? string.Empty);
                }
                else
                {
                    trailing = (task.StatusLabel ?? string.Empty)
                        + (task.Percent >= 0 ? " " + task.Percent + "%" : string.Empty);
                }
                trailingW = Math.Min(S(112f), MeasureText(g, trailing, fontMeta) + S(4f));
            }

            List<ChipView> allChips = HeaderChips();
            List<ChipView> selected = new List<ChipView>();
            float gap = S(4f);
            float maxChipWidth = Math.Max(0f, rightLimit - titleX - S(92f));
            float used = 0f;
            foreach (ChipView chip in allChips)
            {
                if (chip.Kind == "running") continue;
                float width = ChipWidth(g, chip);
                if (used + (selected.Count > 0 ? gap : 0f) + width > maxChipWidth) break;
                selected.Add(chip);
                used += (selected.Count > 1 ? gap : 0f) + width;
            }

            if (selected.Count > 0)
            {
                float chipsStartX = rightLimit - used;
                float x = chipsStartX;
                foreach (ChipView chip in selected)
                {
                    float width = ChipWidth(g, chip);
                    DrawChip(g, chip, x, cy, width, S(22f));
                    x += width + gap;
                }
                titleRight = chipsStartX - S(8f);
            }
            else if (task != null)
            {
                DrawRow(g, trailing, fontMeta, stateColor, rightLimit - trailingW, S(4f), trailingW, Height - S(8f), StringAlignment.Far);
                titleRight = rightLimit - trailingW - S(6f);
            }

            string title = task != null && !string.IsNullOrEmpty(task.Title) ? task.Title : (labels.EmptyTitle ?? "Task float");
            DrawRow(g, title, fontAppTitle, task != null ? ColText : ColSub, titleX, S(4f), Math.Max(S(20f), titleRight - titleX), Height - S(8f), StringAlignment.Near);
            DrawButtonGlyphs(g, true, hoverClose);
            DrawButtonGlyphs(g, false, hoverFold);
        }

        private void RenderSurface(Graphics g)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;

            using (SolidBrush bg = new SolidBrush(Color.FromArgb(BackgroundAlpha, ColBg.R, ColBg.G, ColBg.B)))
            using (GraphicsPath card = RoundRect(new RectangleF(0f, 0f, Width, Height), S(14f)))
            {
                g.FillPath(bg, card);
            }
            using (Pen border = new Pen(ColBorder, S(1f)))
            {
                RectangleF edge = new RectangleF(S(0.5f), S(0.5f), Width - S(1f), Height - S(1f));
                DrawRound(g, border, edge, S(13.5f));
            }

            if (state == null)
            {
                DrawHeaderChrome(g);
                return;
            }
            if (collapsed)
            {
                PaintCollapsed(g);
                return;
            }
            PaintExpanded(g);
        }

        private void Redraw()
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                using (Bitmap bitmap = new Bitmap(Width, Height, PixelFormat.Format32bppArgb))
                {
                    using (Graphics graphics = Graphics.FromImage(bitmap))
                    {
                        graphics.Clear(Color.Transparent);
                        RenderSurface(graphics);
                    }

                    IntPtr screenDc = GetDC(IntPtr.Zero);
                    IntPtr memDc = CreateCompatibleDC(screenDc);
                    IntPtr hBitmap = bitmap.GetHbitmap(Color.FromArgb(0));
                    IntPtr oldBitmap = SelectObject(memDc, hBitmap);
                    try
                    {
                        NativePoint destination = new NativePoint { X = Left, Y = Top };
                        NativePoint source = new NativePoint { X = 0, Y = 0 };
                        NativeSize size = new NativeSize { Width = Width, Height = Height };
                        BlendFunction blend = new BlendFunction
                        {
                            BlendOp = AC_SRC_OVER,
                            BlendFlags = 0,
                            SourceConstantAlpha = 255,
                            AlphaFormat = AC_SRC_ALPHA,
                        };
                        UpdateLayeredWindow(Handle, screenDc, ref destination, ref size, memDc, ref source, 0, ref blend, ULW_ALPHA);
                    }
                    finally
                    {
                        SelectObject(memDc, oldBitmap);
                        DeleteObject(hBitmap);
                        DeleteDC(memDc);
                        ReleaseDC(IntPtr.Zero, screenDc);
                    }
                }
            }
            catch
            {
                // A transient GDI failure is retried by the next state/timer redraw.
            }
        }

        private bool OverButton(Point p, out bool close)
        {
            if (closeRect.Contains(p))
            {
                close = true;
                return true;
            }
            if (foldRect.Contains(p))
            {
                close = false;
                return true;
            }
            close = false;
            return false;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (dragging)
            {
                Point cursor = Cursor.Position;
                int dx = cursor.X - dragStartScreen.X;
                int dy = cursor.Y - dragStartScreen.Y;
                if (!dragMoved && (Math.Abs(dx) > 2 || Math.Abs(dy) > 2)) dragMoved = true;
                if (dragMoved)
                {
                    int nx = dragWindowStart.X + dx;
                    int ny = dragWindowStart.Y + dy;
                    Location = ClampToVisibleArea(new Rectangle(nx, ny, Width, Height)).Location;
                }
                return;
            }

            bool closeHit;
            bool onButton = OverButton(e.Location, out closeHit);
            bool newClose = onButton && closeHit;
            bool newFold = onButton && !closeHit;
            if (newClose != hoverClose || newFold != hoverFold)
            {
                hoverClose = newClose;
                hoverFold = newFold;
                Redraw();
            }
            Cursor = onButton ? Cursors.Hand : Cursors.SizeAll;
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (hoverClose || hoverFold)
            {
                hoverClose = false;
                hoverFold = false;
                Redraw();
            }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            bool closeHit;
            if (OverButton(e.Location, out closeHit))
            {
                if (closeHit) Close();
                else ToggleCollapsed();
                return;
            }
            dragging = true;
            dragMoved = false;
            dragStartScreen = Cursor.Position;
            dragWindowStart = Location;
            Capture = true;
        }

        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            base.OnMouseCaptureChanged(e);
            if (!Capture && dragging)
            {
                dragging = false;
                if (dragMoved) EmitPreferences();
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button == MouseButtons.Left && dragging)
            {
                bool moved = dragMoved;
                dragging = false;
                Capture = false;
                if (moved) EmitPreferences();
            }
        }

        protected override void OnMouseDoubleClick(MouseEventArgs e)
        {
            base.OnMouseDoubleClick(e);
            if (e.Button != MouseButtons.Left) return;
            bool ignored;
            if (OverButton(e.Location, out ignored)) return;
            ToggleCollapsed();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                timer.Dispose();
                saveTimer.Dispose();
                fontAppTitle.Dispose();
                fontTitle.Dispose();
                fontEmptyTitle.Dispose();
                fontStatus.Dispose();
                fontPhase.Dispose();
                fontMeta.Dispose();
            fontPreview.Dispose();
            fontCount.Dispose();
            fontRowTitle.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    internal static class Program
    {
        private static string FlagValue(string[] args, string flag)
        {
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == flag) return args[i + 1];
            }
            return null;
        }

        private static int FlagInt(string[] args, string flag)
        {
            int value;
            return int.TryParse(FlagValue(args, flag), out value) ? value : 0;
        }

        [STAThread]
        private static void Main(string[] args)
        {
            if (args.Length < 1 || string.IsNullOrEmpty(args[0]))
            {
                Environment.Exit(2);
                return;
            }
            try
            {
                OverlayForm.EnableDpiAwareness();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                if (args.Length >= 3 && args[1] == "--snapshot")
                {
                    using (OverlayForm form = new OverlayForm(args[0]))
                    {
                        form.SaveSnapshot(args[2], args.Length >= 4 && args[3] == "collapsed");
                    }
                    return;
                }
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
                int hostPid = FlagInt(args, "--host-pid");
                string startXText = FlagValue(args, "--start-x");
                string startYText = FlagValue(args, "--start-y");
                bool hasStartPosition = startXText != null && startYText != null;
                int startX = 0;
                int startY = 0;
                if (hasStartPosition)
                {
                    hasStartPosition = int.TryParse(startXText, out startX) && int.TryParse(startYText, out startY);
                }
                bool startCollapsed = FlagInt(args, "--start-collapsed") != 0;
                using (OverlayForm form = new OverlayForm(args[0], hostPid, startX, startY, hasStartPosition, startCollapsed))
                {
                    Application.Run(form);
                }
            }
            catch (Exception error)
            {
                OverlayForm.WriteControl(new ControlMessage
                {
                    Type = "crashed",
                    Message = error.GetType().Name + ": " + error.Message,
                });
                Environment.ExitCode = 1;
            }
        }
    }
}
