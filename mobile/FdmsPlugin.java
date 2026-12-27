package zw.co.ikmsoftwares.billpay;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.bouncycastle.pkcs.jcajce.JcaPKCS10CertificationRequestBuilder;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.Arrays;
import java.util.Locale;
import javax.net.ssl.*;
import javax.security.auth.x500.X500Principal;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Test-only device. No caller-supplied URLs, redirects or private-key exports. */
@CapacitorPlugin(name="FdmsTest")
public class FdmsPlugin extends Plugin {
    private static final String HOST = "https://fdmsapitest.zimra.co.zw/";
    private static final String STORE = "AndroidKeyStore";
    private static final String ALG = "SHA256withECDSA";

    private static String field(PluginCall c, String name, String pattern) {
        String s = c.getString(name, "");
        if (!s.matches(pattern)) throw new IllegalArgumentException();
        return s;
    }

    private static String b64(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }

    private static JSObject send(PluginCall c, String path, JSONObject body, SSLContext tls) throws Exception {
        HttpsURLConnection h = (HttpsURLConnection)new URL(HOST + path).openConnection();
        try {
            h.setInstanceFollowRedirects(false);
            h.setUseCaches(false);
            h.setConnectTimeout(12000);
            h.setReadTimeout(35000);
            h.setRequestProperty("DeviceModelName",field(c,"model","[ -~]{1,80}"));
            h.setRequestProperty("DeviceModelVersion",field(c,"version","[ -~]{1,40}"));
            h.setRequestProperty("Accept","application/json");
            if (tls!=null) h.setSSLSocketFactory(tls.getSocketFactory());
            if (body!=null) {
                byte[] data=body.toString().getBytes(UTF_8);
                h.setRequestMethod("POST");
                h.setRequestProperty("Content-Type","application/json");
                h.setDoOutput(true);
                h.setFixedLengthStreamingMode(data.length);
                try(OutputStream stream=h.getOutputStream()){stream.write(data);}
            }
            int status=h.getResponseCode();
            if(status!=200) throw new Rejected(status);
            try(InputStream in=h.getInputStream(); ByteArrayOutputStream buffer=new ByteArrayOutputStream()){
                byte[] chunk=new byte[4096];
                int n;
                while((n=in.read(chunk))!=-1){
                    if(buffer.size()+n>524288) throw new IOException();
                    buffer.write(chunk,0,n);
                }
                JSObject reply=new JSObject(buffer.toString("UTF-8"));
                if(reply.optString("operationID","").isEmpty()) throw new IOException();
                return reply;
            }
        } finally { h.disconnect(); }
    }

    private static class Rejected extends IOException {
        final int status;
        Rejected(int status){ this.status=status; }
    }

    private static X509Certificate certificate(String pem, PublicKey pub) throws Exception {
        X509Certificate cert=(X509Certificate)CertificateFactory.getInstance("X.509")
            .generateCertificate(new ByteArrayInputStream(pem.getBytes(UTF_8)));
        cert.checkValidity();
        if(!Arrays.equals(pub.getEncoded(),cert.getPublicKey().getEncoded())) throw new GeneralSecurityException();
        return cert;
    }

    private static SSLContext context(PrivateKey key, X509Certificate cert) throws Exception {
        X509ExtendedKeyManager km=new X509ExtendedKeyManager(){
            public String[] getClientAliases(String t, Principal[] p){return "EC".equals(t)?new String[]{"test"}:null;}
            public String chooseClientAlias(String[] t, Principal[] p, Socket s){return Arrays.asList(t).contains("EC")?"test":null;}
            public String chooseEngineClientAlias(String[] t, Principal[] p, SSLEngine e){return chooseClientAlias(t,p,null);}
            public PrivateKey getPrivateKey(String a){return "test".equals(a)?key:null;}
            public X509Certificate[] getCertificateChain(String a){return "test".equals(a)?new X509Certificate[]{cert}:null;}
            public String[] getServerAliases(String t, Principal[] p){return null;}
            public String chooseServerAlias(String t, Principal[] p, Socket s){return null;}
        };
        SSLContext tls=SSLContext.getInstance("TLS");
        tls.init(new KeyManager[]{km},null,null);
        return tls;
    }

    @PluginMethod
    public void exchange(PluginCall call) {
        try {
            String id=field(call,"device","[1-9][0-9]{0,9}");
            int number=Integer.parseInt(id);
            String method=field(call,"method","VerifyTaxpayerInformation|RegisterDevice|GetConfig|GetStatus|OpenDay|SubmitReceipt|CloseDay|Sign");
            String serial=field(call,"serial","[a-zA-Z0-9._:-]{1,20}");
            String alias="billpay.fdms.test."+id;
            KeyStore ks=KeyStore.getInstance(STORE);
            ks.load(null);
            if (method.equals("VerifyTaxpayerInformation") || method.equals("RegisterDevice")) {
                if(ks.containsAlias(alias)) {
                    call.reject("This test ID already has a phone key. Check its registration before proceeding.");
                    return;
                }
                JSONObject body=new JSONObject().put("activationKey",field(call,"activation","[A-Za-z0-9]{8}"));
                if(method.equals("VerifyTaxpayerInformation")){
                    body.put("deviceSerialNo",serial);
                    JSObject r=send(call,"Public/v1/"+id+"/"+method,body,null);
                    call.resolve(new JSObject().put("name",r.getString("taxPayerName")).put("tin",r.getString("taxPayerTIN"))
                        .put("branch",r.getString("deviceBranchName")));
                    return;
                }
                KeyPairGenerator generator=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,STORE);
                generator.initialize(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN|KeyProperties.PURPOSE_VERIFY)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).build());
                KeyPair pair=generator.generateKeyPair();
                String cn="ZIMRA-"+serial+"-"+String.format(Locale.ROOT,"%010d",number);
                X500Principal subject=new X500Principal("CN="+cn);
                byte[] csr=new JcaPKCS10CertificationRequestBuilder(subject,pair.getPublic())
                    .build(new JcaContentSignerBuilder(ALG).build(pair.getPrivate())).getEncoded();
                body.put("certificateRequest","-----BEGIN CERTIFICATE REQUEST-----\n"+
                    Base64.encodeToString(csr,Base64.DEFAULT)+"-----END CERTIFICATE REQUEST-----\n");
                JSObject result=send(call,"Public/v1/"+id+"/"+method,body,null);
                X509Certificate cert=certificate(result.getString("certificate"),pair.getPublic());
                boolean match=false;
                for(org.bouncycastle.asn1.x500.RDN rdn:org.bouncycastle.asn1.x500.X500Name.getInstance(
                     cert.getSubjectX500Principal().getEncoded()).getRDNs(org.bouncycastle.asn1.x500.style.BCStyle.CN)){
                    if(cn.equals(rdn.getFirst().getValue().toString())) match=true;
                }
                if(!match) throw new GeneralSecurityException();
                call.resolve(result);
                return;
            }
            PrivateKey key=(PrivateKey)ks.getKey(alias,null);
            X509Certificate cert=certificate(call.getString("certificate",""),ks.getCertificate(alias).getPublicKey());
            if(method.equals("Sign")){
                String text=call.getString("text","");
                if(!text.startsWith(id)||text.length()>8192) throw new IllegalArgumentException();
                byte[] bytes=text.getBytes(UTF_8);
                Signature signature=Signature.getInstance(ALG);
                signature.initSign(key);
                signature.update(bytes);
                call.resolve(new JSObject().put("hash",b64(MessageDigest.getInstance("SHA-256").digest(bytes)))
                    .put("signature",b64(signature.sign())));
                return;
            }
            JSONObject body=null;
            if(!method.equals("GetStatus")&&!method.equals("GetConfig")){
                body=call.getObject("body");
                if(body==null) throw new IllegalArgumentException();
            }
            call.resolve(send(call,"Device/v1/"+id+"/"+method,body,context(key,cert)));
        } catch(Rejected e) {
            call.reject("ZIMRA test service returned HTTP "+e.status+". Check the test device and operation history.");
        } catch(Exception e) {
            call.reject("Could not confirm the FDMS test operation. Check your connection, certificate and device details.");
        }
    }
}
