import {readFileSync,writeFileSync} from 'node:fs'
const root='android/app/src/main/'
function patch(file,changes){
  let content=readFileSync(file,'utf8')
  for(const [before,after] of changes){
    if(!content.includes(before)) throw Error('Unexpected Capacitor template in '+file)
    content=content.replace(before,after)
  }
  writeFileSync(file,content)
}
patch(root+'AndroidManifest.xml',[
  ['android:allowBackup="true"','android:allowBackup="false" android:usesCleartextTraffic="false"'],
  ['@mipmap/ic_launcher_round','@drawable/billpay'],
  ['@mipmap/ic_launcher','@drawable/billpay'],
  ['<!-- Permissions -->','<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />']
])
patch('android/app/build.gradle',[
  ['release {','debug { applicationIdSuffix ".test041" }\n        release {'],
  ['versionCode 1','versionCode 401'],
  ['versionName "1.0"','versionName "0.4.1"']
])
patch(root+'res/values/styles.xml',[
  ['<item name="android:background">@drawable/splash</item>',`<item name="windowSplashScreenBackground">#0B233E</item>
        <item name="windowSplashScreenAnimatedIcon">@drawable/billpay</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>`]
])
writeFileSync(root+'res/drawable/billpay.xml',`<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
  <path android:fillColor="#0B233E" android:pathData="M0,0h108v108H0z"/>
  <path android:fillColor="#67EBCC" android:pathData="M31,28H77V80L69,75L61,80L54,75L47,80L39,75L31,80z"/>
  <path android:fillColor="#0B233E" android:pathData="M40,39h28v5H40zM40,50h18v5H40zM40,61h24v5H40z"/>
</vector>`)

// Keep the previously installed debug app and its private records intact.
import {mkdirSync} from 'node:fs'
mkdirSync('android/app/src/debug/res/values',{recursive:true})
writeFileSync('android/app/src/debug/res/values/strings.xml',`<resources>
  <string name="app_name">BillPay Test 0.4.1</string>
  <string name="title_activity_main">BillPay Test 0.4.1</string>
</resources>`)

// Native test-device bridge. Keep credentials out of Capacitor debug logs.
const java=root+'java/zw/co/ikmsoftwares/billpay/'
patch(java+'MainActivity.java',[
  ['extends BridgeActivity {}',`extends BridgeActivity {
    @Override protected void onCreate(android.os.Bundle state) {
        registerPlugin(FdmsPlugin.class);
        registerPlugin(ReminderPlugin.class);
        registerPlugin(DevicePlugin.class);
        super.onCreate(state);
    }
}`]
])
writeFileSync(java+'DevicePlugin.java',readFileSync('DevicePlugin.java'))
writeFileSync(java+'ReminderPlugin.java',readFileSync('ReminderPlugin.java'))
writeFileSync(java+'ReminderPolicy.java',readFileSync('ReminderPolicy.java'))
writeFileSync(java+'FdmsPlugin.java',readFileSync('FdmsPlugin.java'))
patch('android/app/build.gradle',[
  ['dependencies {',`dependencies {
    implementation 'androidx.work:work-runtime:2.10.5'
    implementation 'org.bouncycastle:bcpkix-jdk18on:1.87'`],
  ['android {',`android {
    packaging {
        resources.excludes += ['META-INF/versions/9/OSGI-INF/MANIFEST.MF']
        resources.pickFirsts += ['META-INF/LICENSE.md']
    }`]
])
