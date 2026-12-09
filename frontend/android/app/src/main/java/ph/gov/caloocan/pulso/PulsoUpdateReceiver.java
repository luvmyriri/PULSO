package ph.gov.caloocan.pulso;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Restore OS-managed checks after reboot, in-place app update, or background alarm wakeup. */
public class PulsoUpdateReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        Context app = context.getApplicationContext();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            // Schedule native work only; no network, activity or WebView here.
            PulsoUpdateMonitor.restoreSchedule(app);
        } else if (PulsoUpdateMonitor.ALARM_ACTION.equals(action)) {
            PendingResult pending = goAsync();
            PulsoUpdateMonitor.EXECUTOR.execute(() -> {
                try {
                    PulsoUpdateMonitor.check(app);
                } catch (Exception ignored) {
                    // Retry on next scheduled wakeup.
                } finally {
                    PulsoUpdateMonitor.scheduleNextAlarm(app);
                    pending.finish();
                }
            });
        }
    }
}
