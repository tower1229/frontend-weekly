<?php
declare(strict_types=1);
require __DIR__.'/aliyun-ingress.php';
$count = 0;
foreach (['frontend-weekly.com','www.frontend-weekly.com','frontend-weekly.com:443',
          'www.frontend-weekly.com:443','frontend-weekly.com:80','other.invalid',''] as $i=>$host) {
    foreach (['https','http','https,http','http, https','HTTPS',' https','https ',null] as $j=>$proto) {
        $input = ['HTTP_HOST'=>$host, 'HTTPS'=>'on', 'REQUEST_SCHEME'=>'https', 'SERVER_PORT'=>'443'];
        if ($proto !== null) $input['HTTP_X_FORWARDED_PROTO']=$proto;
        if (weekly_aliyun_https($input) !== ($i<4 && $j===0)) throw new RuntimeException('unexpected ingress decision');
        $count++;
    }
}
echo "ingress checks: $count\n";
