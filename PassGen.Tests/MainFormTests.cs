using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Windows.Forms;

namespace PassGen.Tests;

public class MainFormTests
{
    [Fact]
    public void InvalidOptionsDisableCopyAndValidOptionsRestorePassword()
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try
            {
                using var form = new MainForm();
                const BindingFlags flags = BindingFlags.Instance | BindingFlags.NonPublic;
                object? Field(string name) => typeof(MainForm).GetField(name, flags)!.GetValue(form);
                foreach (var name in new[] { "CheckBoxCapital", "CheckBoxLower", "CheckBoxNumber", "CheckBoxLine", "CheckBoxSpecial" })
                    ((CheckBox)Field(name)!).Checked = false;

                Assert.Equal("", Field("_password"));
                Assert.False(((Button)Field("ButtonCopy")!).Enabled);
                Assert.False(string.IsNullOrEmpty(((RichTextBox)Field("FieldPassword")!).Text));

                // Оба обработчика должны игнорировать ошибку, не обращаясь к буферу.
                foreach (var name in new[] { "ButtonCopy_Click", "FieldPassword_Click" })
                    typeof(MainForm).GetMethod(name, flags)!.Invoke(form, [form, EventArgs.Empty]);

                ((CheckBox)Field("CheckBoxNumber")!).Checked = true;
                Assert.True(((Button)Field("ButtonCopy")!).Enabled);
                var password = Assert.IsType<string>(Field("_password"));
                Assert.Equal(12, password.Length);
                Assert.All(password, c => Assert.True(char.IsAsciiDigit(c)));
                Assert.Null(Field("_generationError"));
                Assert.Equal(password, ((RichTextBox)Field("FieldPassword")!).Text);

                int errors = 0;
                Action report = () => errors++;
                typeof(MainForm).GetField("_reportClipboardError", flags)!.SetValue(form, report);
                var writer = typeof(MainForm).GetField("_writeClipboard", flags)!;
                foreach (var name in new[] { "ButtonCopy_Click", "FieldPassword_Click" })
                {
                    var method = typeof(MainForm).GetMethod(name, flags)!;
                    Action<string> busy = _ => throw new System.Runtime.InteropServices.ExternalException();
                    writer.SetValue(form, busy);
                    int before = errors;
                    method.Invoke(form, [form, EventArgs.Empty]);
                    Assert.Equal(before + 1, errors);
                    string? copied = null;
                    Action<string> retry = value => copied = value;
                    writer.SetValue(form, retry);
                    method.Invoke(form, [form, EventArgs.Empty]);
                    Assert.Equal(password, copied);
                }
            }
            catch (Exception ex) { failure = ex; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        Assert.True(thread.Join(TimeSpan.FromSeconds(20)), "STA form test timed out");
        if (failure is not null) ExceptionDispatchInfo.Capture(failure).Throw();
    }
}
