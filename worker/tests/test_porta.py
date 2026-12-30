"""A rede que faltava: a bateria do worker não roda contra o banco de uso."""
import pytest

from porta import PORTA_DE_USO, porta_de_teste


def test_a_porta_do_banco_de_teste_passa():
    assert porta_de_teste("http://127.0.0.1:55321") == 55321


def test_o_banco_de_uso_e_recusado_dizendo_o_que_fazer():
    with pytest.raises(RuntimeError) as e:
        porta_de_teste(f"http://127.0.0.1:{PORTA_DE_USO}")
    assert "banco de USO" in str(e.value)
    assert "test:worker" in str(e.value)


def test_sem_url_e_recusado():
    with pytest.raises(RuntimeError) as e:
        porta_de_teste(None)
    assert "SUPABASE_URL" in str(e.value)


def test_url_sem_porta_e_recusada():
    """Uma url hospedada não tem porta, e aí a bateria não sabe qual banco é — pior que o de uso."""
    with pytest.raises(RuntimeError) as e:
        porta_de_teste("https://projeto.supabase.co")
    assert "sem porta" in str(e.value)
