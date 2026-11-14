@echo off
echo ===================================================
echo Starting AgriSense MongoDB Instance...
echo ===================================================
set MONGOD="C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe"
set DBPATH="%~dp0..\..\data\mongo_db"
set LOGPATH="%~dp0..\..\data\mongo_db\mongod.log"

if not exist %DBPATH% (
    mkdir %DBPATH%
)

%MONGOD% --dbpath %DBPATH% --logpath %LOGPATH% --logappend --bind_ip 127.0.0.1 --port 27017 --wiredTigerCacheSizeGB 1 --setParameter diagnosticDataCollectionEnabled=false

