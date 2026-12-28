package zw.co.ikmsoftwares.billpay;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Handler;
import android.os.Looper;
import android.view.HapticFeedbackConstants;
import android.view.View;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name="BillPayDevice")
public class DevicePlugin extends Plugin {
    private static final String SCOPE="billpay.session.v1";
    private SharedPreferences prefs(){return getContext().getSharedPreferences("login",Context.MODE_PRIVATE);}

    @PluginMethod public void restore(PluginCall call){
        String value=prefs().getString("sealed","");
        String token="";
        try{if(!value.isEmpty())token=ReminderPlugin.unseal(value,SCOPE);}
        catch(Exception invalid){prefs().edit().clear().commit();}
        call.resolve(new JSObject().put("token",token));
    }
    @PluginMethod public void remember(PluginCall call){
        String token=call.getString("token","");
        try{
            if(!token.isEmpty()&&!token.matches("[a-f0-9]{64}"))throw new IllegalArgumentException();
            SharedPreferences.Editor edit=prefs().edit().clear();
            if(!token.isEmpty())edit.putString("sealed",ReminderPlugin.seal(token,SCOPE));
            if(!edit.commit())throw new IllegalStateException();
            call.resolve();
        }catch(Exception ex){call.reject("Unable to save this session.");}
    }
    @PluginMethod public void cue(PluginCall call){
        String type=call.getString("type","tap");
        boolean ok=type.equals("success"),tap=type.equals("tap");
        getActivity().runOnUiThread(()->{
            try{
                View view=getActivity().getWindow().getDecorView();
                if(call.getBoolean("haptic",false)){
                    int code=tap?HapticFeedbackConstants.VIRTUAL_KEY:HapticFeedbackConstants.LONG_PRESS;
                    if(!tap&&android.os.Build.VERSION.SDK_INT>=30)code=ok?HapticFeedbackConstants.CONFIRM:HapticFeedbackConstants.REJECT;
                    view.performHapticFeedback(code);
                }
                AudioManager audio=(AudioManager)getContext().getSystemService(Context.AUDIO_SERVICE);
                if(!tap&&call.getBoolean("sound",false)&&audio.getRingerMode()==AudioManager.RINGER_MODE_NORMAL){
                    ToneGenerator tone=new ToneGenerator(AudioManager.STREAM_NOTIFICATION,50);
                    tone.startTone(ok?ToneGenerator.TONE_PROP_ACK:ToneGenerator.TONE_PROP_NACK,220);
                    new Handler(Looper.getMainLooper()).postDelayed(tone::release,400);
                }
            }catch(Exception ignored){/* Feedback must never interrupt a payment. */}
            call.resolve();
        });
    }
}
