<?php
declare(strict_types=1);

// Specific to the two virtual hosts covered by Aliyun ticket 000FLTH9AR.
function weekly_aliyun_https(array $server): bool
{
    $host = strtolower($server['HTTP_HOST'] ?? '');
    return in_array($host, ['frontend-weekly.com', 'www.frontend-weekly.com',
        'frontend-weekly.com:443', 'www.frontend-weekly.com:443'], true)
        && ($server['HTTP_X_FORWARDED_PROTO'] ?? null) === 'https';
}
