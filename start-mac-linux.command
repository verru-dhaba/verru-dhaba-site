#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install the LTS version from https://nodejs.org and run this again."
  read -p "Press Enter to close"; exit 1
fi
[ -d node_modules ] || { echo "Installing, please wait..."; npm install; }
if [ ! -f .env ]; then
  printf 'PORT=3000\nWHATSAPP_NUMBER=919019934781\nADMIN_USER=admin\nADMIN_PASSWORD=admin12345\nREQUIRE_CUSTOMER_LOGIN=false\n' > .env
fi
echo
echo "Opening http://localhost:3000/login.html"
echo "Admin login: admin / admin12345   (change it in the .env file)"
echo "Keep this window open while using the site. Press Ctrl+C to stop."
echo
( sleep 3; (open http://localhost:3000/login.html || xdg-open http://localhost:3000/login.html) >/dev/null 2>&1 ) &
node server.js
