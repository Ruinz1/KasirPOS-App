<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Mailgun, Postmark, AWS and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    // Notifikasi push ke HP (Web Push). Buat kunci: php artisan webpush:vapid
    'webpush' => [
        'public_key' => env('VAPID_PUBLIC_KEY'),
        'private_key' => env('VAPID_PRIVATE_KEY'),
        'subject' => env('VAPID_SUBJECT'),
    ],

    'whatsapp' => [
        // "meta" = langsung ke Meta WhatsApp Cloud API, "gateway" = via chat.api.co.id
        'provider' => env('WHATSAPP_PROVIDER', 'gateway'),

        'base_url' => env('WHATSAPP_API_BASE_URL', 'https://chat.api.co.id'),
        'api_key' => env('WHATSAPP_API_KEY'),
        'phone_number_id' => env('WHATSAPP_PHONE_NUMBER_ID'),

        // Template WA (APPROVED di Meta) untuk notifikasi owner: {{1}} outlet, {{2}} judul, {{3}} isi
        'owner_alert_template' => env('WHATSAPP_OWNER_ALERT_TEMPLATE'),

        'meta' => [
            'graph_url' => env('WHATSAPP_META_GRAPH_URL', 'https://graph.facebook.com/v21.0'),
            'access_token' => env('WHATSAPP_META_ACCESS_TOKEN'),
            'phone_number_id' => env('WHATSAPP_META_PHONE_NUMBER_ID'),
            'business_account_id' => env('WHATSAPP_META_WABA_ID'),
        ],
    ],

    // QZ Tray (cetak nota dapur langsung ke printer di laptop kasir).
    // Path relatif ke storage/app. Kosong = QZ Tray tetap jalan, tapi minta "Allow".
    'qz' => [
        'certificate' => env('QZ_CERT_PATH', 'qz/digital-certificate.txt'),
        'private_key' => env('QZ_PRIVATE_KEY_PATH', 'qz/private-key.pem'),
    ],

];
