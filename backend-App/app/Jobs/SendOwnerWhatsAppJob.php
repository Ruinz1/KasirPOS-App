<?php

namespace App\Jobs;

use App\Models\Store;
use App\Services\WhatsAppNotifier;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * WA ke owner outlet. Pesan keluar WhatsApp wajib memakai template yang sudah
 * disetujui Meta; nama template diatur di WHATSAPP_OWNER_ALERT_TEMPLATE dengan
 * 3 parameter body: {{1}} nama outlet, {{2}} judul, {{3}} isi.
 */
class SendOwnerWhatsAppJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 2;

    public function __construct(private readonly int $storeId, private readonly string $title, private readonly string $body)
    {
    }

    public function handle(): void
    {
        $store = Store::withoutGlobalScopes()->find($this->storeId);
        $template = config('services.whatsapp.owner_alert_template');
        if (!$store || !$store->owner_whatsapp || !$template) {
            return;
        }
        WhatsAppNotifier::sendTemplate($store->owner_whatsapp, $template, [
            $store->name,
            $this->title,
            $this->body,
        ]);
    }
}
