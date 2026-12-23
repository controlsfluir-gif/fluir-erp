# Put the ERP on Render

`render.yaml` describes everything Render has to create: the ERP, a private PostgreSQL database and a disk for documents, all in Singapore (Render has no region in India).

Expected cost at Render's prices in December 2026: about US$16 a month before tax (ERP 7, database 6, storage about 2.75). Check the total Render shows before you approve it.

## 1. Put the code on GitHub

1. Sign in at github.com and create a new repository named `fluir-erp`. Choose **Private**.
2. On the new repository's page choose **uploading an existing file**.
3. Open the `render-upload` folder, select everything inside it, drag it onto the page and choose **Commit changes**.

`render-upload` holds only program files. Never upload `.env` or a data or backup folder.

## 2. Create it on Render

1. Sign in at render.com with GitHub and allow access to the `fluir-erp` repository only.
2. Add your payment method.
3. Choose **New > Blueprint**, pick `fluir-erp`, check the cost and approve.
4. Wait until `fluir-erp` shows **Live**, then open its `https://….onrender.com` address. You should see "Create the director account".

**Do not create an account there if you want to move your existing data.** Data can be moved only to a server with no accounts.

## 3. Move your data

1. On Render open `fluir-erp` > **Environment** and copy the value of `TRANSFER_TOKEN`. It can read all your data, so never send it to anyone.
2. On the office computer open `.env` in Notepad and add these two lines:

   ```
   CLOUD_URL=https://your-address.onrender.com
   CLOUD_TOKEN=the value you copied
   ```

3. Close the ERP on the office computer. Then, in the `fluir-erp` folder, run:

   ```
   npm run cloud:push -- --yes
   ```

It checks that every table has the same number of records on both sides. After that the ERP on the office computer refuses to start with live data, so there is only one set of books. Sign in at the new address with the same email and password.

To start with an empty system instead, create the director account at the new address with the `SETUP_CODE` shown under **Environment**.

## 4. Keep backups on your side

The server makes a backup every day and keeps seven. Those are on the same Render account, so download them too. Double-click `Get cloud backup.cmd` on the office computer: it saves the newest backup to `cloud` inside the `BACKUP_COPY_DIR` folder (Google Drive).

To do that every day at 11:00, run this once in PowerShell from the `fluir-erp` folder:

```
schtasks /Create /TN "FLUIR ERP cloud backup" /SC DAILY /ST 11:00 /TR "'$PWD\Get cloud backup.cmd' auto"
```

If no backup is downloaded for three days, the ERP warns the Director.

To restore one of them on an office computer: `npm run restore -- "<full folder path>" --yes`.

## 5. Before staff use it

- Sign in, open one order and one document, and check the figures against the old system.
- Open the activity log and check that the address beside your sign-in is your own internet address. The limit on wrong passwords depends on it.
- Email alerts: add `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM` under **Environment**. Render blocks port 25.

## Updating later

Upload the changed files to the same GitHub repository, then choose **Manual Deploy** on Render. The ERP is unavailable for a short time while it restarts.
