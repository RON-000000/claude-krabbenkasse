#!/usr/bin/perl
# Counts the tokens in Claude Code's own transcripts and keeps a small ledger of them.
# Core Perl alone, no modules. One call works for a bounded time and prints one line of JSON.
#
#   count.pl --projects DIR --ledger DIR [--transcript FILE] [--cwd DIR] [--budget SECONDS]
#            [--all] [--details]
#
# What it writes: numbers, session and message ids, model ids and hashes of paths. Never a
# text, a title or a folder name; those are read on the spot for --details and only printed.
use strict;
use warnings;
no warnings 'recursion';

my %opt = (budget => 5);
while (@ARGV) {
    my $name = shift @ARGV;
    $name =~ s/^--//;
    $opt{$name} = $name =~ /^(?:all|details)$/ ? 1 : shift @ARGV;
}
my $projects = $opt{projects} // die "no --projects\n";
my $ledger   = $opt{ledger}   // die "no --ledger\n";
my $began    = time;
my $VERSION  = 1;
my $ID       = 10;                 # bytes kept of a message id: its random end
my $KEEP_DAYS = 35;
eval { setpriority(0, 0, 10) };    # low priority; not every system has it

# ---------------------------------------------------------------- small helpers

# FNV-1a, 64 bit: enough to tell a few thousand paths apart, and in every Perl.
sub hashed {
    my ($text) = @_;
    use integer;
    my $h = -3750763034362895579;
    $h = ($h ^ $_) * 1099511628211 for unpack 'C*', $text;
    return sprintf '%016x', $h;
}

sub shown { my ($s) = @_; $s =~ s/(["\\])/\\$1/g; $s =~ s/([\x00-\x1f])/sprintf '\\u%04x', ord $1/ge; return qq("$s") }

# The same rule as hooks/project.ts: a worktree belongs to its repository.
sub root_of {
    my ($cwd) = @_;
    my $root = $cwd;
    $root =~ s{[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(?=[\\/]|$).*$}{}s;
    return length $root ? $root : $cwd;
}

# A JSON string's inside as UTF-8 bytes.
sub plain {
    my ($s) = @_;
    my %short = (n => "\n", t => "\t", r => "\r", b => "\b", f => "\f");
    $s =~ s{\\u([dD][89abAB]..)\\u([dD][c-fC-F]..)}{my $c = chr(0x10000 + ((hex($1) - 0xD800) << 10) + hex($2) - 0xDC00); utf8::encode($c); $c}ge;
    $s =~ s{\\(?:u([0-9a-fA-F]{4})|(.))}{defined $1 ? do { my $c = chr hex $1; utf8::encode($c); $c } : $short{$2} // $2}gse;
    return $s;
}

# The name Claude Code gives the folder of a start folder's transcripts, to recognise it by.
sub munged {
    my ($path) = @_;
    utf8::decode($path);
    $path =~ s/([^A-Za-z0-9])/ord $1 > 0xFFFF ? '--' : '-'/ge;
    return $path;
}

# ---------------------------------------------------------------- reading a line

# The place after the string whose opening quote is at $p.
sub past_string {
    my ($s, $p) = @_;
    while (1) {
        $p = index $$s, '"', $p + 1;
        return length $$s if $p < 0;
        my $back = $p;
        $back-- while substr($$s, $back - 1, 1) eq '\\';
        return $p + 1 unless ($p - $back) % 2;
    }
}

# The place after the object or list that opens at $p.
sub past_nested {
    my ($s, $p) = @_;
    my $depth = 0;
    pos($$s) = $p;
    while ($$s =~ /["{}\[\]]/g) {
        my $c = substr $$s, pos($$s) - 1, 1;
        if ($c eq '"') { pos($$s) = past_string($s, pos($$s) - 1) }
        elsif ($c eq '{' || $c eq '[') { $depth++ }
        elsif (--$depth == 0) { return pos $$s }
    }
    return length $$s;
}

# The raw values of the wanted keys of the one object that opens at $p, never of one inside it:
# a tool's input or a pasted text may well hold a "usage" of its own.
sub values_at {
    my ($s, $p, %want) = @_;
    my %found;
    $p++;
    while (1) {
        pos($$s) = $p;
        last unless $$s =~ /\G[\s,]*"/g;
        my $key_at = pos($$s) - 1;
        my $end = past_string($s, $key_at);
        my $key = substr $$s, $key_at + 1, $end - $key_at - 2;
        pos($$s) = $end;
        last unless $$s =~ /\G\s*:\s*/g;
        my $from = pos $$s;
        my $c = substr $$s, $from, 1;
        if ($c eq '"') { $p = past_string($s, $from) }
        elsif ($c eq '{' || $c eq '[') { $p = past_nested($s, $from) }
        else { $$s =~ /\G[^,}\]]*/g; $p = pos $$s }
        $found{$key} = [$from, $p] if $want{$key};
    }
    return \%found;
}

sub raw { my ($s, $at) = @_; return $at ? substr($$s, $at->[0], $at->[1] - $at->[0]) : '' }
sub text_of { my $r = raw(@_); return $r =~ /^"(.*)"$/s ? $1 : '' }
sub number { my ($s, $key) = @_; return $s =~ /"$key":(\d+)/ ? $1 + 0 : 0 }

# The counts of one usage object: new input, cache writes for 5 minutes and 1 hour, cache reads, output.
sub counts_of {
    my ($usage) = @_;
    my $inner = $usage =~ s/"cache_creation":(\{[^{}]*\})// ? $1 : '';
    my $write = number($usage, 'cache_creation_input_tokens');
    my $hour  = number($inner, 'ephemeral_1h_input_tokens');
    $hour = $write if $hour > $write;
    return (number($usage, 'input_tokens'), $write - $hour, $hour, number($usage, 'cache_read_input_tokens'), number($usage, 'output_tokens'));
}

# What decides the price beside the model: ~l a long prompt (Haiku 5.5), ~f the fast mode, ~a a round outside the
# outer figures, mostly a call to the advisor.
sub model_key {
    my ($model, $usage, $counts, $is_extra) = @_;
    $model =~ s/[^A-Za-z0-9._\-]//g;
    $model = 'unbekannt' unless length $model;
    my $key = substr $model, 0, 60;
    $key .= '~l' if $key =~ /haiku-5-5/ && $counts->[0] + $counts->[1] + $counts->[2] + $counts->[3] > 100_000;
    $key .= '~f' if $usage =~ /"speed":"fast"/;
    $key .= '~a' if $is_extra;
    return $key;
}

# One line as { id, sid, at, parts => { model key => [five counts] } }, or nothing.
sub message_of {
    my ($line) = @_;
    my $top = values_at($line, 0, type => 1, message => 1, sessionId => 1, timestamp => 1, uuid => 1);
    return unless raw($line, $top->{type}) eq '"assistant"' && $top->{message} && substr($$line, $top->{message}[0], 1) eq '{';
    my $m = values_at($line, $top->{message}[0], id => 1, model => 1, usage => 1);
    return unless $m->{usage} && substr($$line, $m->{usage}[0], 1) eq '{';
    my $model = text_of($line, $m->{model});
    return if $model eq '<synthetic>';
    my $usage = raw($line, $m->{usage});
    my $outer = $usage;
    # The rounds inside: those of the model that answered are in the outer figures already. Outside them
    # stand an advisor's, a compaction's, and the attempt of a model that declined before another took over.
    my %parts;
    my $inside = values_at(\$usage, 0, iterations => 1)->{iterations};
    if ($inside) {
        my $list = raw(\$usage, $inside);
        substr($outer, $inside->[0], $inside->[1] - $inside->[0]) = 'null';
        my $outside = $list =~ /"type":"fallback_message"/ ? qr/"type":"(?:advisor_message|compaction|message)"/ : qr/"type":"(?:advisor_message|compaction)"/;
        if ($list =~ $outside) {
            my $p = 1;
            while (($p = index $list, '{', $p) >= 0) {
                my $end = past_nested(\$list, $p);
                my $one = substr $list, $p, $end - $p;
                $p = $end;
                next unless $one =~ $outside;
                my @c = counts_of($one);
                my $by = $one =~ /"model":"([^"\\]*)"/ ? $1 : $model;
                my $sum = $parts{ model_key($by, $one, \@c, 1) } ||= [(0) x 5];
                $sum->[$_] += $c[$_] for 0 .. 4;
            }
        }
    }
    my @c = counts_of($outer);
    $parts{ model_key($model, $outer, \@c, 0) } = \@c;
    my $id = text_of($line, $m->{id}) || text_of($line, $top->{uuid});
    return unless length $id;
    return {
        id  => substr(("\0" x $ID) . $id, -$ID),
        sid => text_of($line, $top->{sessionId}),
        at  => epoch_of(text_of($line, $top->{timestamp})),
        parts => \%parts,
    };
}

sub epoch_of {
    my ($iso) = @_;
    return 0 unless $iso =~ /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)/;
    my ($y, $m, $d, $h, $min, $sec) = ($1, $2, $3, $4, $5, $6);
    # Days since 1970 by the calendar's own arithmetic, so that no module is needed.
    $y-- if $m <= 2;
    my $era = int($y / 400);
    my $yoe = $y - $era * 400;
    my $doy = int((153 * ($m + ($m > 2 ? -3 : 9)) + 2) / 5) + $d - 1;
    my $doe = $yoe * 365 + int($yoe / 4) - int($yoe / 100) + $doy;
    return ($era * 146097 + $doe - 719468) * 86400 + $h * 3600 + $min * 60 + $sec;
}

my %day_cache;
sub day_of {
    my ($epoch) = @_;
    return $day_cache{ int($epoch / 900) } ||= do { my @t = localtime $epoch; sprintf '%04d%02d%02d', $t[5] + 1900, $t[4] + 1, $t[3] };
}
# Noon of a day that many days ago, so that a change of the clocks never skips one.
sub day_ago {
    my ($n) = @_;
    my @t = localtime $began;
    return day_of($began - ($t[2] - 12) * 3600 - $n * 86400);
}

# ---------------------------------------------------------------- the ledger

my $state_file = "$ledger/kasse.tsv";
my $ids_file   = "$ledger/ids.bin";
my (%dir, %file, %sum, %chat, %day);
my ($ids_length, $since, $is_complete) = (0, 0, 0);
my $is_loaded = 0;

sub load {
    %dir = %file = %sum = %chat = %day = ();
    ($ids_length, $since, $is_complete, $is_loaded) = (0, $began, 0, 0);
    return 1 unless -e $state_file;
    # One that is there but cannot be read just now must not be taken for a new one and written over.
    open my $in, '<:raw', $state_file or die "ledger: $!\n";
    my $is_whole = 0;
    my $is_known = 0;
    while (my $l = <$in>) {
        chomp $l;
        my @f = split /\t/, $l, -1;
        my $kind = shift @f;
        if    ($kind eq 'F') { my $k = shift @f; $file{$k} = \@f }
        elsif ($kind eq 'A') { my $k = join "\t", splice @f, 0, 4; $sum{$k} = \@f }
        elsif ($kind eq 'C') { my $k = join "\t", splice @f, 0, 2; $chat{$k} = \@f }
        elsif ($kind eq 'T') { $day{"$f[0]\t$f[1]"} = $f[2] }
        elsif ($kind eq 'D') { $dir{ $f[0] } = [@f[1, 2]] }
        elsif ($kind eq 'V') { $is_known = $f[0] == $VERSION; ($ids_length, $since, $is_complete) = @f[1 .. 3] }
        elsif ($kind eq 'E') { $is_whole = 1 }
    }
    close $in;
    return $is_loaded = 1 if $is_known && $is_whole && (-s $ids_file || 0) >= $ids_length;
    return 0;
}

sub save {
    my ($new_ids) = @_;
    open my $ids, (-e $ids_file ? '+<:raw' : '+>:raw'), $ids_file or die "ids: $!\n";
    # Whatever a call that died left behind its last whole ledger is cut off here.
    truncate $ids, $ids_length or die "ids: $!\n";
    seek $ids, 0, 2;
    print $ids $new_ids or die "ids: $!\n";
    close $ids or die "ids: $!\n";
    $ids_length += length $new_ids;
    my $oldest = day_ago($KEEP_DAYS);
    my $tmp = "$state_file.neu";
    open my $out, '>:raw', $tmp or die "ledger: $!\n";
    print $out join("\t", 'V', $VERSION, $ids_length, $since, $is_complete), "\n";
    print $out join("\t", 'D', $_, @{ $dir{$_} }), "\n" for sort keys %dir;
    for (sort keys %file) {
        # A message at rest for two days gets no higher counts any more.
        my @f = @{ $file{$_} };
        $f[4] = '' if $f[1] && $f[1] < $began - 2 * 86400;
        print $out join("\t", 'F', $_, @f), "\n";
    }
    print $out join("\t", 'A', $_, @{ $sum{$_} }), "\n" for sort keys %sum;
    print $out join("\t", 'C', $_, @{ $chat{$_} }), "\n" for sort keys %chat;
    for (sort keys %day) { print $out "T\t$_\t$day{$_}\n" if (split /\t/)[1] ge $oldest }
    print $out "E\n";
    close $out or die "ledger: $!\n";
    rename $tmp, $state_file or die "ledger: $!\n";
}

# Adds a message's counts, or takes them away again with $sign -1.
sub book {
    my ($b, $sign) = @_;
    my ($pid, $sid, $kind, $at, $parts) = @$b{qw(pid sid kind at parts)};
    my $all = 0;
    for my $model (keys %$parts) {
        my $row = $sum{"$pid\t$sid\t$kind\t$model"} ||= [(0) x 5];
        for (0 .. 4) { $row->[$_] += $sign * $parts->{$model}[$_]; $all += $parts->{$model}[$_] }
    }
    return unless $at;
    $day{ "$pid\t" . day_of($at) } += $sign * $all;
    my $c = $chat{"$sid\t$pid"} ||= [$at, $at];
    $c->[0] = $at if $at < $c->[0];
    $c->[1] = $at if $at > $c->[1];
}

# The last message of a file goes into the ledger with its counts: its next line may bring higher ones.
sub packed { my ($b) = @_; return join '|', unpack('H*', $b->{id}), @$b{qw(pid sid kind at)}, map { join ',', $_, @{ $b->{parts}{$_} } } sort keys %{ $b->{parts} } }
sub unpacked {
    my ($s) = @_;
    return unless $s;
    my ($id, $pid, $sid, $kind, $at, @parts) = split /\|/, $s;
    my %b = (id => pack('H*', $id), pid => $pid, sid => $sid, kind => $kind, at => $at, parts => {});
    for (@parts) { my ($model, @c) = split /,/; $b{parts}{$model} = \@c }
    return \%b;
}

# ---------------------------------------------------------------- the folders

# The start folder behind a folder of transcripts, from the transcripts: the one that gives the folder
# its name, else the first one told in a chat, else in a sub-agent's file.
sub cwd_of {
    my ($name, @paths) = @_;
    my $first;
    my $tried = 0;
    for my $path (@paths) {
        last if ++$tried > 12;
        open my $in, '<:raw', $path or next;
        my $read = 0;
        while (my $l = <$in>) {
            $read += length $l;
            if ($l =~ /"cwd":"((?:[^"\\]|\\.)*)"/) {
                my $cwd = plain($1);
                my $m = munged($cwd);
                return ($cwd, 1) if $m eq $name || (length $m > 150 && substr($m, 0, 150) eq substr($name, 0, 150));
                $first //= $cwd;
            }
            last if $read > 1_000_000;
        }
    }
    return ($first, 0);
}

# Every transcript in a folder as [path, size, mtime, is main].
sub transcripts {
    my ($path, $level) = @_;
    opendir my $d, $path or return;
    my @found;
    for my $name (readdir $d) {
        next if $name eq '.' || $name eq '..';
        my $p = "$path/$name";
        if ($name =~ /\.jsonl\z/) {
            next if $name =~ /journal\.jsonl\z/;
            my @s = stat $p;
            push @found, [$p, $s[7], $s[9], $level == 0] if @s && -f _;
        } elsif ($level < 8 && $name !~ /\.[a-z]{2,5}\z/ && !-l $p && -d _) {
            push @found, transcripts($p, $level + 1);
        }
    }
    return @found;
}

my %listed;                        # folder hash => [folder name, files]
my %home_of;                       # session id => project, where its own transcript lies

sub list_folder {
    my ($name, $key) = @_;
    my @files = transcripts("$projects/$name", 0);
    $listed{$key} = [$name, \@files];
    if (@files && !($dir{$key} && $dir{$key}[1])) {
        my @main = sort { $a->[2] <=> $b->[2] } grep { $_->[3] } @files;
        my ($cwd, $is_sure) = cwd_of($name, map { $_->[0] } @main, grep { !$_->[3] } @files);
        # A folder counted already stays with its project unless the real one turns up.
        $dir{$key} = [hashed(root_of($cwd)), $is_sure] if defined $cwd && ($is_sure || !$dir{$key});
    }
    return;
}

# ---------------------------------------------------------------- one call

my $own_dir = '';
my $own_sid = '';
if (($opt{transcript} // '') =~ m{([^/\\]+)[/\\]([^/\\]+)\.jsonl\z}) { ($own_dir, $own_sid) = (hashed($1), $2) }
sub own_project { return $dir{$own_dir} ? $dir{$own_dir}[0] : hashed(root_of($opt{cwd} // '')) }

if (!-d $ledger) {
    my $path = '';
    for (split m{/}, $ledger) { $path .= "$_/"; mkdir $path, 0700 unless -d $path }
}
# The system lets go of this lock by itself when its holder dies, so none is ever left over.
open my $lock, '>>', "$ledger/schloss" or die "lock: $!\n";
my $is_busy = !flock $lock, 2 | 4;

my ($bytes, $left, $own_left) = (0, 0, 0);
if ($is_busy) { load(); $own_left = $left = $is_complete ? 0 : 1 }
else {
    if (!load()) {
        # Broken or of another version: kept aside, and counted anew.
        rename $state_file, "$state_file.alt";
        rename $ids_file, "$ids_file.alt";
        %dir = %file = %sum = %chat = %day = ();
        ($ids_length, $since, $is_complete) = (0, $began, 0);
    }
    scan();
}
answer();
exit 0;

sub scan {
    opendir my $d, $projects or return;
    my %name_of = map { (hashed($_) => $_) } grep { $_ ne '.' && $_ ne '..' && -d "$projects/$_" } readdir $d;
    # A folder never seen may belong to this project, such as that of a new worktree.
    my $is_all = $opt{all} || !$is_complete;
    list_folder($name_of{$_}, $_) for sort grep { $is_all || !$dir{$_} } keys %name_of;
    my $own = own_project();
    if (!$is_all) { list_folder($name_of{$_}, $_) for sort grep { !$listed{$_} && $dir{$_}[0] eq $own } keys %name_of }

    my (@todo, %there);
    for my $key (keys %listed) {
        my $pid = $dir{$key} && $dir{$key}[0] or next;
        my $name = $listed{$key}[0];
        for my $f (@{ $listed{$key}[1] }) {
            my ($path, $size, $mtime, $is_main) = @$f;
            my $rel = substr $path, length($projects) + 1;
            my $fkey = hashed($rel);
            $there{$fkey} = 1;
            my $rest = substr $rel, length($name) + 1;
            my ($sid) = $rest =~ m{^([^/]+?)(?:\.jsonl)?(?:/|\z)};
            $home_of{$sid} = $pid if $is_main;
            my $known = $file{$fkey};
            $bytes += $size;
            next if $known && $known->[0] == $size && $known->[1] == $mtime;
            my $open = $size - ($known && $known->[2] <= $size ? $known->[2] : 0);
            push @todo, { path => $path, key => $fkey, size => $size, mtime => $mtime, sid => $sid, pid => $pid, kind => $is_main ? 'm' : 's', open => $open };
            $left += $open;
            $own_left += $open if $pid eq $own;
        }
    }
    if ($is_all) { delete $file{$_} for grep { !$there{$_} } keys %file }
    if (!@todo) { if ($is_all && !$is_complete) { $is_complete = 1; save('') } return }

    # This project first, and in it the older chats: what a later one copied belongs to them.
    @todo = sort { ($b->{pid} eq $own) <=> ($a->{pid} eq $own) || $a->{mtime} <=> $b->{mtime} || $a->{path} cmp $b->{path} } @todo;
    my $ids = '';
    if ($ids_length) { open my $in, '<:raw', $ids_file or die "ids: $!\n"; read $in, $ids, $ids_length; close $in }
    my %seen;
    my $is_big = $left > 20_000_000;
    if ($is_big) { $seen{$_} = 1 for unpack "(a$ID)*", $ids }
    my $is_seen = sub {
        my ($id) = @_;
        return 1 if $seen{$id};
        return 0 if $is_big;
        my $p = -1;
        while (($p = index $ids, $id, $p + 1) >= 0) { return 1 unless $p % $ID }
        return 0;
    };
    my $new_ids = '';
    my $is_over = 0;
    for my $t (@todo) {
        my $done = read_file($t, $is_seen, \%seen, \$new_ids, \$is_over);
        $left -= $done;
        $own_left -= $done if $t->{pid} eq $own;
        # Asked only after a file: where the listing alone takes this long, each call still gets on.
        $is_over ||= time - $began >= $opt{budget};
        last if $is_over;
    }
    $is_over = 0 if $left <= 0;
    $is_complete = 1 if $is_all && !$is_over;
    ($left, $own_left) = (0, 0) unless $is_over;
    save($new_ids);
}

# Reads what was added to one file; answers how many of the open bytes that settled.
sub read_file {
    my ($t, $is_seen, $seen, $new_ids, $is_over) = @_;
    open my $in, '<:raw', $t->{path} or return $t->{open};
    my $known = $file{ $t->{key} };
    my ($from, $last) = (0, undef);
    if ($known) {
        ($from, $last) = ($known->[2], unpacked($known->[4]));
        # Shorter, or other bytes before the place reached: the file was written anew. It is read from
        # the start, and what was counted is known by its ids; the last message may have grown there.
        $from = 0 if $from > $t->{size} || $from && mark_at($in, $from) ne $known->[3];
    }
    seek $in, $from, 0;
    my $start = $from;
    my %here;
    $here{ $last->{id} } = $last if $last;
    my $lines = 0;
    my $since_check = 0;
    while (my $l = <$in>) {
        # A line still being written waits for the next call.
        last unless substr($l, -1) eq "\n";
        $from += length $l;
        $since_check += length $l;
        if (++$lines % 500 == 0 || $since_check > 8_000_000) {
            $since_check = 0;
            $$is_over = 1 if time - $began >= $opt{budget};
        }
        if (index($l, '"usage":{') >= 0 && index($l, '"type":"assistant"') >= 0 && (my $m = message_of(\$l))) {
            if (my $before = $here{ $m->{id} }) {
                # The same message on another line: the last one counts.
                book($before, -1);
                $before->{parts} = $m->{parts};
                book($before, 1);
                $last = $before;
            } elsif (!$is_seen->($m->{id})) {
                $seen->{ $m->{id} } = 1;
                $$new_ids .= $m->{id};
                # A line copied into a resumed chat still names the chat it was written in.
                $m->{sid} = $t->{sid} unless $m->{sid} =~ /\A[A-Za-z0-9_-]{1,64}\z/;
                $m->{pid} = $home_of{ $m->{sid} } // $t->{pid};
                $m->{kind} = $t->{kind};
                book($m, 1);
                $here{ $m->{id} } = $last = $m;
            }
        }
        last if $$is_over;
    }
    my $is_through = !$$is_over || $from >= $t->{size};
    # Size and time are noted only once all of it is read, so that a rest is found again.
    $file{ $t->{key} } = [$is_through ? ($t->{size}, $t->{mtime}) : (-1, 0), $from, $from ? mark_at($in, $from) : '', $last ? packed($last) : ''];
    # A file with a rest always leaves something open, also one read anew from its start.
    return $t->{open} if $is_through;
    return $from - $start < $t->{open} ? $from - $start : $t->{open} - 1;
}

sub mark_at {
    my ($in, $place) = @_;
    my $n = $place < 64 ? $place : 64;
    my $bytes;
    seek $in, $place - $n, 0;
    read $in, $bytes, $n;
    return hashed($bytes // '');
}

# ---------------------------------------------------------------- the answer

sub rows { my ($of) = @_; return '[' . join(',', map { '[' . join(',', shown($_), @{ $of->{$_} }) . ']' } sort keys %$of) . ']' }
sub add { my ($to, $model, $c) = @_; my $r = $to->{$model} ||= [(0) x 5]; $r->[$_] += $c->[$_] for 0 .. 4 }
sub total { my ($of) = @_; my $n = 0; for my $r (values %$of) { $n += $_ for @$r } return $n }

sub answer {
    my $own = own_project();
    my (%main, %sub, %project, %by_chat, %by_project, %first);
    for (keys %sum) {
        my ($pid, $sid, $kind, $model) = split /\t/;
        my $c = $sum{$_};
        add($kind eq 'm' ? \%main : \%sub, $model, $c) if $sid eq $own_sid;
        add($by_project{$pid} ||= {}, $model, $c);
        add($by_chat{$sid} ||= {}, $model, $c) if $pid eq $own;
    }
    %project = %{ $by_project{$own} || {} };
    for (keys %chat) { my (undef, $pid) = split /\t/; my $at = $chat{$_}[0]; $first{$pid} = $at if !$first{$pid} || $at < $first{$pid} }
    my $today = $day{ "$own\t" . day_ago(0) } || 0;
    my $week = 0;
    $week += $day{ "$own\t" . day_ago($_) } || 0 for 0 .. 6;
    my $percent = $bytes ? int(100 * ($bytes - $left) / $bytes) : 0;
    my @out = (
        '"v":1',
        '"busy":' . ($is_busy ? 'true' : 'false'),
        '"left":' . $left,
        '"ownLeft":' . $own_left,
        '"percent":' . ($percent > 99 && $left ? 99 : $percent),
        '"since":' . $since,
        '"chat":{"main":' . rows(\%main) . ',"sub":' . rows(\%sub) . '}',
        '"project":{"rows":' . rows(\%project) . ",\"today\":$today,\"week\":$week,\"first\":" . ($first{$own} || 0) . '}',
    );
    if ($opt{details}) {
        my %n = map { ($_ => total($by_chat{$_})) } keys %by_chat;
        my @chats = sort { $n{$b} <=> $n{$a} || $a cmp $b } grep { $n{$_} } keys %n;
        my $count = @chats;
        splice @chats, 8 if @chats > 8;
        # Where the transcripts lie, asked of the folders of this project alone.
        my (%path, %folder);
        if (opendir my $d, $projects) {
            for my $name (readdir $d) {
                my $k = $dir{ hashed($name) } or next;
                push @{ $folder{ $k->[0] } }, $name;
            }
        }
        for my $sid (@chats) { for my $name (@{ $folder{$own} || [] }) { my $p = "$projects/$name/$sid.jsonl"; $path{$sid} = $p if -f $p } }
        push @out, "\"chatCount\":$count", '"chats":[' . join(',', map {
            my $c = $chat{"$_\t$own"};
            '{"id":' . shown($_) . ',"rows":' . rows($by_chat{$_}) . ',"last":' . ($c ? $c->[1] : 0) . ',"title":"' . title_of($path{$_}) . '"}'
        } @chats) . ']';
        my %p = map { ($_ => total($by_project{$_})) } keys %by_project;
        my @all = sort { $p{$b} <=> $p{$a} || $a cmp $b } grep { $p{$_} } keys %p;
        my $many = @all;
        splice @all, 10 if @all > 10;
        push @out, "\"projectCount\":$many", '"projects":[' . join(',', map {
            '{"id":' . shown($_) . ',"rows":' . rows($by_project{$_}) . ',"name":' . shown(name_of_project($folder{$_})) . ',"isOwn":' . ($_ eq $own ? 'true' : 'false') . '}'
        } @all) . ']';
    }
    print '{', join(',', @out), "}\n";
}

# The last part of the project's folder, read from a transcript that is still there.
sub name_of_project {
    my ($names) = @_;
    for my $is_strict (1, 0) {
        for my $name (@{ $names || [] }) {
            my @files = transcripts("$projects/$name", 0);
            my ($cwd, $is_sure) = cwd_of($name, map { $_->[0] } sort { $b->[3] <=> $a->[3] || $a->[2] <=> $b->[2] } @files);
            next if !defined $cwd || $is_strict && !$is_sure;
            return $1 if root_of($cwd) =~ m{([^/\\]+)[/\\]*\z};
        }
    }
    return '';
}

# At most $max characters of a JSON string's inside, cut neither within an escape nor within a character.
sub cut {
    my ($s, $max) = @_;
    $s =~ /\A((?:\\u[0-9a-fA-F]{4}|\\.|[\xC0-\xFF][\x80-\xBF]*|[^\\]){0,$max})/s;
    return $1;
}

# A chat's title as the raw inside of a JSON string: the person's own, else Claude's, else its first words.
sub title_of {
    my ($path) = @_;
    return '' unless $path;
    open my $in, '<:raw', $path or return '';
    my $size = -s $in;
    my %title;
    for my $from ($size > 300_000 ? ($size - 300_000, 0) : (0)) {
        seek $in, $from, 0;
        my $part;
        read $in, $part, 300_000;
        while ($part =~ /^\{"type":"(custom|ai)-title","(?:custom|ai)Title":"((?:[^"\\]|\\.){1,400})/gm) { $title{$1} = $2 }
        last if %title;
    }
    my $title = $title{custom} // $title{ai};
    return cut($title, 80) if defined $title;
    seek $in, 0, 0;
    my $read = 0;
    while (my $l = <$in>) {
        last if ($read += length $l) > 2_000_000;
        next unless index($l, '"type":"user"') >= 0;
        my $top = values_at(\$l, 0, type => 1, message => 1, isMeta => 1);
        next if raw(\$l, $top->{type}) ne '"user"' || raw(\$l, $top->{isMeta}) eq 'true' || !$top->{message};
        my $m = values_at(\$l, $top->{message}[0], content => 1);
        my $said = raw(\$l, $m->{content});
        if ($said =~ /\A\[/) { $said = $said =~ /"type":"text","text":(".*)/s ? substr($1, 0, past_string(\"$1", 0)) : '' }
        next unless $said =~ /\A"([^<].*)"\z/s;
        return cut($1, 80);
    }
    return '';
}
