using System;
using System.Runtime.InteropServices;

static class FolderPicker {  // the current Windows folder dialog; the one in WinForms is the old tree
    public static string Show(IntPtr owner, string title) {
        var d = (IFileDialog) new FileOpenDialog();
        uint o;
        d.GetOptions(out o);
        d.SetOptions(o | 0x60);
        d.SetTitle(title);
        if (d.Show(owner) != 0) return null;
        IShellItem i;
        d.GetResult(out i);
        IntPtr p;
        i.GetDisplayName(0x80058000, out p);
        try {
            return Marshal.PtrToStringUni(p);
        } finally { Marshal.FreeCoTaskMem(p); }
    }
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    class FileOpenDialog {}
    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileDialog {
        [PreserveSig]
        int Show(IntPtr owner);
        void SetFileTypes(uint n, IntPtr f);
        void SetFileTypeIndex(uint i);
        void GetFileTypeIndex(out uint i);
        void Advise(IntPtr e, out uint c);
        void Unadvise(uint c);
        void SetOptions(uint o);
        void GetOptions(out uint o);
        void SetDefaultFolder(IShellItem i);
        void SetFolder(IShellItem i);
        void GetFolder(out IShellItem i);
        void GetCurrentSelection(out IShellItem i);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string s);
        void GetFileName(out IntPtr s);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string s);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string s);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string s);
        void GetResult(out IShellItem i);
    }
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
        void BindToHandler(IntPtr b, ref Guid h, ref Guid r, out IntPtr v);
        void GetParent(out IShellItem p);
        void GetDisplayName(uint n, out IntPtr s);
    }
}
