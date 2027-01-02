# مفتاح توقيع الأندرويد (IMEI Log) — الاسترجاع

آخر تحديث: 2 يناير 2027

## الهوية

| | |
|---|---|
| الملف | `imeilog-release.jks` |
| النوع | PKCS12 |
| alias | `imeilog-release` |
| المفتاح | RSA 4096 · SHA256withRSA |
| الصلاحية | 10000 يوم (2 يناير 2027 → 20 مايو 2054) |
| بصمة الشهادة SHA-256 | `D9:20:8D:17:62:D7:87:F5:BB:1C:B1:C4:B4:E0:71:8D:78:88:62:00:AF:9A:36:D9:AB:05:AE:B9:4E:35:06:38` |
| بصمة الملف SHA-256 | `38c3bf7db1fc16b947a01bc486a97040c20e7560b9aeb674efcf420cd3aa1b54` |

## النسخة الاحتياطية

- الأرشيف المشفّر: `imeilog-release.jks.enc` — في الريبو الخاص `magdy111/appshub-logs` (في جذر الريبو).
- التشفير: `openssl enc -aes-256-cbc -pbkdf2 -iter 200000`.
- بصمة الأرشيف SHA-256: `d779f46279ba37adfe01690f49b116a81e67d2e285fb9e9bb336bd9ece52da2a`.
- كلمة سر المفتاح وكلمة سر الأرشيف محفوظتان في خزنة مجدي عند Instinct — مش في الريبو ولا في أي ملف.

## خطوات الاسترجاع

1. نزّل `imeilog-release.jks.enc` من جذر الريبو الخاص.
2. اتأكد من بصمة الأرشيف: `sha256sum imeilog-release.jks.enc` — لازم تساوي `d779f462…2da2a`.
3. فك التشفير (هيسأل عن كلمة سر الأرشيف — من الخزنة):
   ```
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in imeilog-release.jks.enc -out imeilog-release.jks
   ```
4. اتأكد من بصمة الملف: `sha256sum imeilog-release.jks` — لازم تساوي `38c3bf7d…1b54`.
5. اتأكد من الشهادة:
   ```
   keytool -list -v -keystore imeilog-release.jks -alias imeilog-release
   ```
   بصمة SHA256 لازم تطابق الرقم اللي فوق.
6. استخدم الملف في البناء من بره الريبو:
   ```
   storeFile=<مسار imeilog-release.jks>
   storePassword=<من الخزنة>
   keyAlias=imeilog-release
   keyPassword=<نفس كلمة سر المفتاح>
   ```

## تحذير

- المفتاح ده هوية التطبيق عند المستخدمين. لو اتغير، كل مستخدم لازم يعيد تثبيت التطبيق من جديد.
- متبنيش أي APK بمفتاح تاني.
- `imeilog-release.jks` نفسه ميتحطش في أي ريبو — المشفّر بس.

## English

### Identity

| | |
|---|---|
| File | `imeilog-release.jks` |
| Type | PKCS12 |
| alias | `imeilog-release` |
| Key | RSA 4096 · SHA256withRSA |
| Validity | 10000 days (2 Jan 2027 → 20 May 2054) |
| Certificate SHA-256 | `D9:20:8D:17:62:D7:87:F5:BB:1C:B1:C4:B4:E0:71:8D:78:88:62:00:AF:9A:36:D9:AB:05:AE:B9:4E:35:06:38` |
| File SHA-256 | `38c3bf7db1fc16b947a01bc486a97040c20e7560b9aeb674efcf420cd3aa1b54` |

### Backup

- Encrypted archive: `imeilog-release.jks.enc`, in the private repo `magdy111/appshub-logs` (repo root).
- Encryption: `openssl enc -aes-256-cbc -pbkdf2 -iter 200000`.
- Archive SHA-256: `d779f46279ba37adfe01690f49b116a81e67d2e285fb9e9bb336bd9ece52da2a`.
- The keystore password and the archive password are stored in Magdy's Instinct vault — never in this repo or any file.

### Recovery

1. Download `imeilog-release.jks.enc` from the private repo root.
2. Check the archive hash: `sha256sum imeilog-release.jks.enc` must equal `d779f462…2da2a`.
3. Decrypt (it asks for the archive password, from the vault):
   ```
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in imeilog-release.jks.enc -out imeilog-release.jks
   ```
4. Check the file hash: `sha256sum imeilog-release.jks` must equal `38c3bf7d…1b54`.
5. Check the certificate:
   ```
   keytool -list -v -keystore imeilog-release.jks -alias imeilog-release
   ```
   The SHA256 fingerprint must match the value above.
6. Point the build at the file from outside the repo:
   ```
   storeFile=<path to imeilog-release.jks>
   storePassword=<from the vault>
   keyAlias=imeilog-release
   keyPassword=<same as the keystore password>
   ```

### Warning

- This key is the app's identity. If it changes, every user has to reinstall the app.
- Never build an APK with a different key.
- Never commit `imeilog-release.jks` itself to any repo — only the encrypted archive.
