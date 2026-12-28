package zw.co.ikmsoftwares.billpay;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Patterns;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.OutputStream;
import java.net.URL;
import java.security.KeyStore;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.TimeUnit;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.charset.StandardCharsets.UTF_8;

@CapacitorPlugin(name="BillPayReminders",permissions={
    @Permission(alias="alerts",strings={"android.permission.POST_NOTIFICATIONS"})
})
public class ReminderPlugin extends Plugin {
    private static final String CHANNEL="collections";
    private static final String STORE="AndroidKeyStore";
    private static final String ALIAS="billpay-reminder-sender";
    private static final Object LOCK=new Object();

    private static SharedPreferences prefs(Context context,String w){
        return context.getSharedPreferences("collections-"+w,Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore ks=KeyStore.getInstance(STORE);
        ks.load(null);
        if(ks.containsAlias(ALIAS)) return (SecretKey)ks.getKey(ALIAS,null);
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,STORE);
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    static synchronized String seal(String plain,String workspace) throws Exception {
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        c.updateAAD(workspace.getBytes(UTF_8));
        return Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+"."+Base64.encodeToString(c.doFinal(plain.getBytes(UTF_8)),Base64.NO_WRAP);
    }
    static synchronized String unseal(String secret,String workspace) throws Exception {
        int split=secret.indexOf('.');
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(secret.substring(0,split),Base64.NO_WRAP)));
        c.updateAAD(workspace.getBytes(UTF_8));
        return new String(c.doFinal(Base64.decode(secret.substring(split+1),Base64.NO_WRAP)),UTF_8);
    }
    private static boolean canAlert(Context ctx){
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }
    @PermissionCallback
    private void enabled(PluginCall call){
        if(getPermissionState("alerts")==PermissionState.GRANTED) manage(call);
        else call.reject("Allow notifications in Android settings to receive daily alerts.");
    }
    @PluginMethod
    public void manage(PluginCall call){
        String action=call.getString("action","");
        String w=call.getString("workspace","");
        if(!w.matches("[a-fA-F0-9-]{36}")){call.reject("Choose a business.");return;}
        Context ctx=getContext();
        if(action.equals("alerts")&&Build.VERSION.SDK_INT>=33&&getPermissionState("alerts")!=PermissionState.GRANTED){
            requestPermissionForAlias("alerts",call,"enabled");
            return;
        }
        try{
            synchronized(LOCK){
                SharedPreferences pref=prefs(ctx,w);
                if(action.equals("pause")){
                    if(pref.contains("rows")&&!pref.edit().remove("rows").commit())throw new Exception();
                    call.resolve();return;
                }
                JSONObject state=new JSONObject(pref.getString("state","{}"));
                JSONObject allowed=state.optJSONObject("approved");
                if(allowed==null){allowed=new JSONObject();state.put("approved",allowed);}
                JSONArray rows=call.getArray("rows");
                String invoice=call.getString("invoice","");
                if(action.equals("alerts")){
                    if(!canAlert(ctx)){call.reject("Enable BillPay notifications in Android settings.");return;}
                    state.put("owner",true);
                }else if(action.equals("mute"))state.put("owner",false);
                else if(action.equals("setup")){
                    String from=call.getString("sender",""),secret=call.getString("key","");
                    if(!Patterns.EMAIL_ADDRESS.matcher(from).matches()||!secret.matches("re_[A-Za-z0-9_-]{12,200}")){
                        call.reject("Check your sender email and sending key.");return;
                    }
                    state.put("sender",from).put("secret",seal(secret,w));
                    allowed=new JSONObject();state.put("approved",allowed);
                }else if(action.equals("disconnect")){
                    state.remove("sender");state.remove("secret");
                    allowed=new JSONObject();state.put("approved",allowed);
                }else if(action.equals("stop"))allowed.remove(invoice);
                else if(action.equals("approve")){
                    String email=call.getString("email","");
                    if(!state.has("secret")||!Patterns.EMAIL_ADDRESS.matcher(email).matches()){
                        call.reject("Check the sender and customer's email.");return;
                    }
                    if(pref.getBoolean("hold."+invoice,false)){call.reject("Previous delivery is uncertain. Check Resend and follow up manually.");return;}
                    if(pref.getInt("count."+invoice,0)>=4){call.reject("Four reminders already accepted for this invoice.");return;}
                    allowed.put(invoice,email);
                }
                JSONArray active=new JSONArray(),queue=new JSONArray();
                JSONObject current=new JSONObject(),log=new JSONObject();
                for(int i=0;i<rows.length();i++){
                    JSONObject row=rows.getJSONObject(i);
                    String id=row.getString("id");
                    String address=allowed.optString(id,"");
                    if(!address.isEmpty()&&address.equals(row.getString("email"))){
                        active.put(id);current.put(id,address);queue.put(row);
                    }else if(state.optBoolean("owner"))queue.put(new JSONObject().put("due",row.getString("due")));
                    if(pref.contains("log."+id)) log.put(id,pref.getString("log."+id,""));
                }
                state.put("approved",current);
                boolean owner=state.optBoolean("owner");
                SharedPreferences.Editor edit=pref.edit().putString("state",state.toString());
                if(queue.length()>0)edit.putString("rows",queue.toString());else edit.remove("rows");
                if(!edit.commit())throw new Exception();
                if(!owner||queue.length()==0)NotificationManagerCompat.from(ctx).cancel(w,1);
                String job="billpay-followup-"+w;
                if(queue.length()>0){
                    PeriodicWorkRequest jobRequest=new PeriodicWorkRequest.Builder(Check.class,2,TimeUnit.HOURS)
                        .setInputData(new Data.Builder().putString("workspace",w).build()).build();
                    WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(job,ExistingPeriodicWorkPolicy.KEEP,jobRequest);
                }else WorkManager.getInstance(ctx).cancelUniqueWork(job);
                call.resolve(new JSObject().put("owner",owner&&canAlert(ctx)).put("active",active)
                    .put("sender",state.optString("sender","")).put("log",log));
            }
        }catch(Exception failure){call.reject("Could not save the reminder schedule. Check the settings on this phone.");}
    }

    private static void notifyOwner(Context ctx,String w,int count){
        if(Build.VERSION.SDK_INT>=26)ctx.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"Payment reminders",NotificationManager.IMPORTANCE_DEFAULT));
        Intent intent=new Intent(ctx,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap=PendingIntent.getActivity(ctx,0,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        NotificationManagerCompat.from(ctx).notify(w,1,new NotificationCompat.Builder(ctx,CHANNEL)
            .setSmallIcon(R.drawable.billpay).setContentTitle("BillPay · Payment reminders")
            .setContentText(count+(count==1?" invoice is":" invoices are")+" due or overdue. Open Collections to review.")
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setAutoCancel(true).setContentIntent(tap).build());
    }

    private static int email(JSONObject state,JSONObject row,String w,int count) throws Exception {
        HttpsURLConnection h=(HttpsURLConnection)new URL("https://api.resend.com/emails").openConnection();
        try{
            h.setInstanceFollowRedirects(false);h.setConnectTimeout(7000);h.setReadTimeout(9000);
            h.setRequestMethod("POST");h.setDoOutput(true);
            h.setRequestProperty("Authorization","Bearer "+unseal(state.getString("secret"),w));
            h.setRequestProperty("Content-Type","application/json");
            h.setRequestProperty("Idempotency-Key","billpay-"+row.getString("id")+"-"+count);
            byte[] body=new JSONObject().put("from",state.getString("sender")).put("to",new JSONArray().put(row.getString("email")))
                .put("subject","Payment reminder for "+row.getString("number")).put("text",row.getString("text")).toString().getBytes(UTF_8);
            h.setFixedLengthStreamingMode(body.length);
            try(OutputStream out=h.getOutputStream()){out.write(body);}
            return h.getResponseCode();
        }finally{h.disconnect();}
    }

    public static final class Check extends Worker {
        public Check(Context ctx,WorkerParameters params){super(ctx,params);}
        @Override public Result doWork(){
            String w=getInputData().getString("workspace");
            Context ctx=getApplicationContext();
            SharedPreferences pref=prefs(ctx,w);
            Calendar calendar=Calendar.getInstance(TimeZone.getTimeZone("Africa/Harare"));
            if(!ReminderPolicy.daytime(calendar.get(Calendar.HOUR_OF_DAY)))return Result.success();
            SimpleDateFormat format=new SimpleDateFormat("yyyy-MM-dd",Locale.ROOT);
            format.setTimeZone(calendar.getTimeZone());
            String day=format.format(calendar.getTime());
            long now=calendar.getTimeInMillis();
            try{
                String snapshot;
                JSONArray rows;
                synchronized(LOCK){
                    snapshot=pref.getString("rows","[]");
                    rows=new JSONArray(snapshot);
                    JSONObject state=new JSONObject(pref.getString("state","{}"));
                    int count=0;
                    for(int i=0;i<rows.length();i++)if(rows.getJSONObject(i).getString("due").compareTo(day)<=0)count++;
                    if(count>0&&state.optBoolean("owner")&&canAlert(ctx)&&!day.equals(pref.getString("lastAlert",""))){
                        notifyOwner(ctx,w,count);
                        pref.edit().putString("lastAlert",day).commit();
                    }
                }
                ConnectivityManager network=ctx.getSystemService(ConnectivityManager.class);
                NetworkCapabilities caps=network.getNetworkCapabilities(network.getActiveNetwork());
                if(caps==null||!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED))return Result.success();
                int sent=0;
                for(int i=0;i<rows.length()&&!isStopped()&&sent<20;i++){
                    JSONObject row=rows.getJSONObject(i);
                    if(!row.has("id"))continue;
                    String id=row.getString("id");
                    JSONObject state;
                    int count;
                    synchronized(LOCK){
                        if(!snapshot.equals(pref.getString("rows","")))break;
                        state=new JSONObject(pref.getString("state","{}"));
                        if(!state.has("secret")||!row.getString("email").equals(state.getJSONObject("approved").optString(id,"")))continue;
                        count=pref.getInt("count."+id,0);
                        if(!ReminderPolicy.emailDue(row.getString("due"),day,count,pref.getLong("last."+id,0),now))continue;
                        if(pref.getBoolean("hold."+id,false))continue;
                        if(!pref.edit().putBoolean("hold."+id,true).putString("log."+id,"Unconfirmed · Check Resend before following up.").commit())continue;
                    }
                    sent++;
                    int status;
                    try{status=email(state,row,w,count);}
                    catch(Exception ex){status=0;}
                    synchronized(LOCK){
                        SharedPreferences.Editor change=pref.edit();
                        if(status>=200&&status<300){
                            change.putInt("count."+id,count+1).putLong("last."+id,now).remove("hold."+id)
                                .putString("log."+id,"Accepted by Resend · "+day+" · "+(count+1)+" of 4");
                        }else if(status>=400&&status<500&&status!=409){
                            change.remove("hold."+id).putString("log."+id,"Rejected · HTTP "+status+" · Check your sender.");
                        }
                        if(count+1==4&&status>=200&&status<300 || status<200||status>=300){
                            JSONObject latest=new JSONObject(pref.getString("state","{}"));
                            latest.getJSONObject("approved").remove(id);
                            change.putString("state",latest.toString());
                        }
                        change.commit();
                    }
                }
                return Result.success();
            }catch(Exception error){return Result.retry();}
        }
    }
}
