SHADOWXCHEATZZ FREE KEY GIVEAWAY WEBSITE
========================================

FEATURES
- Admin dashboard protected by a password.
- Admin creates access codes and sets how many successful claims each code allows.
- Customer enters access code, name and mobile number.
- Every successful claim delivers one available product key.
- Product management and stock management.
- Customer/claim history with name, phone, product and delivered key.
- Admin can reset a customer's claim lock.
- Admin can change website title and upload a profile picture.
- Responsive dark red/black design with loading animation.

IMPORTANT HEROKU SETUP
1. Create a Heroku Postgres database add-on for this app.
2. Heroku normally provides DATABASE_URL automatically.
3. Set these Config Vars in Heroku:
   ADMIN_PASSWORD = shadowXD (default is already included; change this for better security)
   SESSION_SECRET = use_a_long_random_secret
4. Deploy this ZIP's contents to the root of your GitHub repository (not the ZIP file itself).
5. Deploy the GitHub repository to Heroku.
6. Open the app URL and add /admin to access the admin dashboard.

LOCAL TEST
- npm install
- Set DATABASE_URL to a PostgreSQL database connection string.
- Set ADMIN_PASSWORD and SESSION_SECRET.
- npm start

SECURITY / DATA
- Do not use the example password as your real admin password.
- Use HTTPS (Heroku app URLs provide HTTPS).
- Heroku's local filesystem is temporary. Uploaded logo files are stored locally and can be lost on dyno restart/redeploy. For permanent logo storage, use an external object-storage service.
- Access codes are single/multi-use according to the maximum successful claims set by admin.
- A phone number is treated as one customer identity for repeat-claim blocking. Admin can reset that customer's claim lock.
- Database stock is consumed only after a successful claim.

FIRST ADMIN LOGIN
Open: https://YOUR-APP.herokuapp.com/admin
Default admin password: shadowXD
You can override it anytime by setting ADMIN_PASSWORD in Heroku Config Vars.
